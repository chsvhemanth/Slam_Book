process.env.NODE_ENV = "test";
process.env.DB_PATH = ":memory:";
process.env.CAPTCHA_MODE = "math";
process.env.SESSION_SECRET = "test-secret";

const request = require("supertest");
const app = require("../server");

function solveCaptchaFromHtml(html) {
  const match = html.match(/CAPTCHA: Solve <strong>(\d+) \+ (\d+)<\/strong>/);
  if (!match) {
    throw new Error("Could not parse CAPTCHA question from form HTML.");
  }
  return String(Number(match[1]) + Number(match[2]));
}

describe("Digital Slam Book - core tests", () => {
  test("GET / renders landing page", async () => {
    const res = await request(app).get("/");
    expect(res.status).toBe(200);
    expect(res.text).toContain("Digital Slam Book");
  });

  test("POST /signup with missing fields returns validation error", async () => {
    const res = await request(app)
      .post("/signup")
      .type("form")
      .send({ username: "", password: "", name: "" });

    expect(res.status).toBe(200);
    expect(res.text).toContain("All fields are required");
  });

  test("Authenticated user can get smart prompts API", async () => {
    const agent = request.agent(app);

    await agent
      .post("/signup")
      .type("form")
      .send({ username: "owner1", password: "pass123", name: "Owner One", email: "owner@example.com" })
      .expect(302);

    const res = await agent
      .get("/api/smart-prompts?relationship=teammate")
      .expect(200);

    expect(res.body.ok).toBe(true);
    expect(Array.isArray(res.body.prompts)).toBe(true);
    expect(res.body.prompts.length).toBeGreaterThan(0);
  });

  test("Duplicate slam submission from same logged-in user is blocked", async () => {
    const ownerAgent = request.agent(app);
    const submitterAgent = request.agent(app);

    await ownerAgent
      .post("/signup")
      .type("form")
      .send({ username: "targetuser", password: "pass123", name: "Target User", email: "target@example.com" })
      .expect(302);

    await ownerAgent.post("/logout").expect(302);

    await submitterAgent
      .post("/signup")
      .type("form")
      .send({ username: "writer1", password: "pass123", name: "Writer One", email: "writer@example.com" })
      .expect(302);

    const formPage1 = await submitterAgent.get("/u/targetuser").expect(200);
    const captcha1 = solveCaptchaFromHtml(formPage1.text);

    const firstSubmit = await submitterAgent
      .post("/u/targetuser/submit")
      .type("form")
      .send({
        from_name: "Writer One",
        first_impression: "Great person",
        best_memory: "Group study",
        one_word: "kind",
        fun_rating: "5",
        looks_rating: "4",
        kindness_rating: "5",
        captcha_answer: captcha1
      })
      .expect(200);

    expect(firstSubmit.text).toContain("Slam submitted");

    const formPage2 = await submitterAgent.get("/u/targetuser").expect(200);
    const captcha2 = solveCaptchaFromHtml(formPage2.text);

    const secondSubmit = await submitterAgent
      .post("/u/targetuser/submit")
      .type("form")
      .send({
        from_name: "Writer One",
        first_impression: "Still great",
        best_memory: "Another memory",
        one_word: "smart",
        fun_rating: "5",
        looks_rating: "4",
        kindness_rating: "5",
        captcha_answer: captcha2
      })
      .expect(200);

    expect(secondSubmit.text).toContain("already submitted a slam");
  });

  test("Login route rate limit eventually blocks excessive attempts", async () => {
    let lastResponse = null;
    for (let i = 0; i < 16; i += 1) {
      lastResponse = await request(app)
        .post("/login")
        .type("form")
        .send({ username: "missing-user", password: "wrong-pass" });
    }

    expect(lastResponse.status).toBe(200);
    expect(lastResponse.text).toContain("Too many login attempts");
  });
});
