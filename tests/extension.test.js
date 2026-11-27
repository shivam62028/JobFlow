import { expect, it } from "vitest";
import "../extension/capture.js";

const { isConfirmation, posting, jobUrl, relatedConfirmation } =
  globalThis.JobFlowCapture;

it("recognizes common confirmation messages while ignoring instructions and errors", () => {
  expect(
    isConfirmation(["Your application has been successfully submitted."]),
  ).toBe(true);
  expect(isConfirmation(["Thank you for applying!"])).toBe(true);
  expect(isConfirmation(["Application successfully submitted"])).toBe(true);
  expect(
    isConfirmation([
      "Apply for this job",
      "Once submitted, you will receive a confirmation",
    ]),
  ).toBe(false);
  expect(isConfirmation(["Application submitted unsuccessfully: failed"])).toBe(
    false,
  );
});

it("ties a confirmation to its job and removes private URL parameters", () => {
  const job = "https://job-boards.greenhouse.io/example/jobs/1234";
  expect(posting(job + "/apply?email=someone%40example.com")).toEqual({
    board: "example",
    url: job,
  });
  expect(
    jobUrl("https://example.com/jobs?candidate=123&gh_jid=1234#apply"),
  ).toBe("https://example.com/jobs?gh_jid=1234");
  expect(relatedConfirmation(job, job + "/confirmation")).toBe(true);
  expect(
    relatedConfirmation(job, "https://job-boards.greenhouse.io/example/thanks"),
  ).toBe(true);
  expect(
    relatedConfirmation(job, "https://job-boards.greenhouse.io/another/thanks"),
  ).toBe(false);
  expect(relatedConfirmation(job, "https://example.com/thanks")).toBe(false);
});
