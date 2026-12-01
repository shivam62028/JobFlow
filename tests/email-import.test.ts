import { describe, expect, it } from "vitest";
import { parseConfirmation } from "../server/email-import.js";

describe("application confirmation parsing", () => {
  it("extracts a company and role from a generic acknowledgement", () => {
    expect(
      parseConfirmation(
        "We've received your application!",
        "Your application for the Platform Engineer role has been received. Thank you for applying.",
        "Northstar Recruiting Team <jobs@northstar.example>",
      ),
    ).toEqual({ company: "Northstar", role: "Platform Engineer" });
  });

  it("uses the company named in the subject when the role is in the email", () => {
    expect(
      parseConfirmation(
        "Thank you for applying to Rubrik",
        "Thank you for applying for the Software Engineer position. We have received your application.",
      ),
    ).toEqual({ company: "Rubrik", role: "Software Engineer" });
  });

  it("keeps a real confirmation with no role in review and pre-fills its company", () => {
    expect(
      parseConfirmation(
        "We've received your application!",
        "Thanks for applying to OakNorth. We've received your application and our team is reviewing it carefully.",
        "OakNorth Talent Team <no-reply@ashbyhq.com>",
      ),
    ).toEqual({ company: "OakNorth", role: null });
  });

  it("does not import a recommendation to apply", () => {
    expect(
      parseConfirmation(
        "Recommended application: Backend Intern",
        "Apply now to be considered for this role.",
        "Job Alerts <alerts@example.com>",
      ),
    ).toBeNull();
  });
});
