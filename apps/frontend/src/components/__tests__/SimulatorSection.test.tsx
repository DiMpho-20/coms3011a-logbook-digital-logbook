import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import type { GradeAssessment, GradeModule, GradeScenario } from "@logbook/shared";

vi.mock("../../api", () => ({
  fetchGradeScenarios: vi.fn(),
  createGradeScenario: vi.fn(),
  updateGradeScenario: vi.fn(),
  deleteGradeScenario: vi.fn(),
  // The simulator must never touch a recorded mark: these exist only so a call to them is visible.
  updateAssessment: vi.fn(),
  updateGradeModule: vi.fn(),
}));

import * as api from "../../api";
import SimulatorSection from "../grades/SimulatorSection";
import { computeModule } from "../../lib/grades";

// ── Fixtures ─────────────────────────────────────────────────────────────

const assessment = (name: string, weight: number, over: Partial<GradeAssessment> = {}): GradeAssessment => ({
  id: name,
  moduleId: "m",
  name,
  section: null,
  weight,
  markObtained: null,
  markMax: null,
  markPercent: null,
  missed: false,
  date: null,
  dateKind: null,
  category: null,
  remind: true,
  position: 0,
  createdAt: "",
  updatedAt: "",
  ...over,
});

/** 25 points secured; a 20% project and a 40% exam to come; target 60. */
const moduleOf = (over: Partial<GradeModule> = {}): GradeModule => ({
  id: "m",
  code: "COMS3011A",
  name: "Software Design",
  academicYear: 2026,
  type: "SEMESTER",
  semester: 1,
  semester1Weight: null,
  targetMark: 60,
  createdAt: "",
  updatedAt: "",
  assessments: [
    assessment("Midterm", 40, { markPercent: 62.5 }),
    assessment("Project", 20),
    assessment("Exam", 40),
  ],
  ...over,
});

const scenario = (id: string, over: Partial<GradeScenario> = {}): GradeScenario => ({
  id,
  moduleId: "m",
  name: id,
  allMark: 60,
  marks: {},
  createdAt: "",
  updatedAt: "",
  ...over,
});

function renderSection(module = moduleOf()) {
  return render(<SimulatorSection module={module} summary={computeModule(module, { target: module.targetMark })} />);
}

const panel = (name: string) => screen.getByRole("region", { name });
const slider = () => screen.getByLabelText("Hypothetical mark on everything left");
/** The simulator has loaded once the saved-scenarios card has its empty or populated state. */
const ready = () => screen.findByRole("region", { name: "Saved scenarios" });

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api.fetchGradeScenarios).mockResolvedValue([]);
});

// ── Layout and honesty ───────────────────────────────────────────────────

describe("the simulator", () => {
  it("shows the what-if, the mark needed, saved scenarios and a comparison", async () => {
    renderSection();
    await ready();
    expect(panel("What if?")).toBeInTheDocument();
    expect(panel("Mark needed on one assessment")).toBeInTheDocument();
    expect(panel("Compare scenarios")).toBeInTheDocument();
    expect(within(panel("Saved scenarios")).getByText(/No saved scenarios yet/)).toBeInTheDocument();
  });

  it("keeps the real result apart from the hypothetical ones in the comparison", async () => {
    vi.mocked(api.fetchGradeScenarios).mockResolvedValue([scenario("Plan A", { allMark: 80 })]);
    renderSection();
    await screen.findByText("Plan A", { selector: "th" });
    const compare = panel("Compare scenarios");
    const real = within(compare).getByRole("rowheader", { name: /Recorded so far/ }).closest("tr")!;
    expect(within(real).getByText("Real")).toBeInTheDocument();
    expect(real).toHaveTextContent("25.0 / 100");
    for (const name of [/What if\? as it stands/, /Plan A/]) {
      expect(within(within(compare).getByRole("rowheader", { name }).closest("tr")!).getByText("Hypothetical")).toBeInTheDocument();
    }
  });

  it("never writes to a recorded mark", async () => {
    vi.mocked(api.createGradeScenario).mockResolvedValue(scenario("Plan A"));
    renderSection();
    await ready();
    fireEvent.change(slider(), { target: { value: "90" } });
    fireEvent.change(screen.getByLabelText("Scenario name"), { target: { value: "Plan A" } });
    fireEvent.click(screen.getByRole("button", { name: "Save as new" }));
    await within(panel("Saved scenarios")).findByText("Loaded");
    expect(api.updateAssessment).not.toHaveBeenCalled();
    expect(api.updateGradeModule).not.toHaveBeenCalled();
  });
});

// ── Mark needed ──────────────────────────────────────────────────────────

describe("the mark needed on one assessment", () => {
  it("defaults to the biggest remaining assessment and solves for each target", async () => {
    renderSection();
    await ready();
    fireEvent.change(slider(), { target: { value: "60" } }); // the project is assumed at 60%: 25 + 12 = 37 before the exam
    const needed = panel("Mark needed on one assessment");
    expect(within(needed).getByLabelText("Assessment")).toHaveValue("Exam");
    const rowFor = (target: string) => within(needed).getByRole("rowheader", { name: new RegExp(`^${target}`) }).closest("tr")!;
    expect(rowFor("50%")).toHaveTextContent("32.5%"); // 13 / 40
    expect(rowFor("60%")).toHaveTextContent("57.5%"); // 23 / 40
    expect(rowFor("70%")).toHaveTextContent("82.5%"); // 33 / 40
    expect(rowFor("75%")).toHaveTextContent("95.0%"); // 38 / 40
  });

  it("marks the module's own target", async () => {
    renderSection();
    await ready();
    const row = within(panel("Mark needed on one assessment")).getByRole("rowheader", { name: /^60%/ });
    expect(row).toHaveTextContent("Your target");
  });

  it("asks for more on the exam when the rest of the work is assumed to go worse", async () => {
    renderSection();
    await ready();
    const needed = panel("Mark needed on one assessment");
    const at60 = () => within(needed).getByRole("rowheader", { name: /^60%/ }).closest("tr")!;
    fireEvent.change(slider(), { target: { value: "100" } });
    expect(at60()).toHaveTextContent("37.5%"); // 25 + 20 = 45; (60 - 45) / 40
    fireEvent.change(slider(), { target: { value: "0" } });
    expect(at60()).toHaveTextContent("87.5%"); // (60 - 25) / 40
  });

  it("says what has been assumed about everything else", async () => {
    renderSection();
    await ready();
    fireEvent.change(slider(), { target: { value: "55" } });
    expect(within(panel("Mark needed on one assessment")).getByText(/taken from What if\? above: 55%/)).toBeInTheDocument();
  });

  it("flags a target that's out of reach, with the best possible", async () => {
    renderSection();
    await ready();
    const needed = panel("Mark needed on one assessment");
    fireEvent.change(slider(), { target: { value: "60" } });
    fireEvent.change(within(needed).getByLabelText("Another target (%)"), { target: { value: "90" } });
    const row = within(needed).getByRole("rowheader", { name: /^90%/ }).closest("tr")!;
    expect(row).toHaveTextContent("Out of reach (best possible 77.0%)"); // 25 + 12 + 40
  });

  it("flags a target that's already secured", async () => {
    renderSection();
    await ready();
    const needed = panel("Mark needed on one assessment");
    fireEvent.change(slider(), { target: { value: "60" } });
    fireEvent.change(within(needed).getByLabelText("Another target (%)"), { target: { value: "30" } });
    expect(within(needed).getByRole("rowheader", { name: /^30%/ }).closest("tr")).toHaveTextContent("Already secured");
  });

  it("can solve for a different assessment", async () => {
    renderSection();
    await ready();
    const needed = panel("Mark needed on one assessment");
    fireEvent.change(slider(), { target: { value: "50" } }); // the exam assumed at 50%: 25 + 20 = 45 before the project
    fireEvent.change(within(needed).getByLabelText("Assessment"), { target: { value: "Project" } });
    expect(within(needed).getByRole("rowheader", { name: /^60%/ }).closest("tr")).toHaveTextContent("75.0%"); // 15 / 20
  });

  it("warns about an invalid custom target instead of using it", async () => {
    renderSection();
    await ready();
    const needed = panel("Mark needed on one assessment");
    fireEvent.change(within(needed).getByLabelText("Another target (%)"), { target: { value: "150" } });
    expect(within(needed).getByText("Enter a target between 0 and 100.")).toBeInTheDocument();
    expect(within(needed).queryByRole("rowheader", { name: /^150%/ })).toBeNull();
  });

  it("needs no assumption when only one assessment is left", async () => {
    const m = moduleOf({
      assessments: [assessment("Midterm", 40, { markPercent: 62.5 }), assessment("Project", 20, { markPercent: 80 }), assessment("Exam", 40)],
    });
    renderSection(m);
    await ready();
    expect(within(panel("Mark needed on one assessment")).getByText(/no assumption is needed/)).toBeInTheDocument();
  });

  it("is absent once everything is marked", async () => {
    const m = moduleOf({ assessments: [assessment("Midterm", 100, { markPercent: 62.5 })] });
    renderSection(m);
    await ready();
    expect(screen.queryByRole("region", { name: "Mark needed on one assessment" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Compare scenarios" })).toBeNull();
  });
});

// ── Saving ───────────────────────────────────────────────────────────────

describe("saving scenarios", () => {
  it("saves the current what-if under a name, and marks it as loaded and saved", async () => {
    vi.mocked(api.createGradeScenario).mockResolvedValue(scenario("Strong finish", { allMark: 80 }));
    renderSection();
    await ready();
    fireEvent.change(slider(), { target: { value: "80" } });
    fireEvent.change(screen.getByLabelText("Scenario name"), { target: { value: "  Strong finish " } });
    fireEvent.click(screen.getByRole("button", { name: "Save as new" }));

    await waitFor(() => expect(api.createGradeScenario).toHaveBeenCalledWith("m", { name: "Strong finish", allMark: 80, marks: {} }));
    const saved = panel("Saved scenarios");
    expect(await within(saved).findByText("Strong finish")).toBeInTheDocument();
    expect(within(saved).getByText("Loaded")).toBeInTheDocument();
    expect(within(panel("What if?")).getByText("Hypothetical — saved as “Strong finish”")).toBeInTheDocument();
    expect(screen.getByLabelText("Scenario name")).toHaveValue(""); // ready for the next one
  });

  it("saves individual marks when the what-if sets each assessment", async () => {
    vi.mocked(api.createGradeScenario).mockResolvedValue(scenario("Mixed"));
    renderSection();
    await ready();
    const what = panel("What if?");
    fireEvent.click(within(what).getByRole("radio", { name: "Set each assessment" }));
    fireEvent.change(within(what).getByLabelText("What-if mark for Exam"), { target: { value: "90" } });
    fireEvent.change(screen.getByLabelText("Scenario name"), { target: { value: "Mixed" } });
    fireEvent.click(screen.getByRole("button", { name: "Save as new" }));
    await waitFor(() =>
      expect(api.createGradeScenario).toHaveBeenCalledWith("m", { name: "Mixed", allMark: 63, marks: { Exam: 90 } })
    );
  });

  it("asks for a name before saving", async () => {
    renderSection();
    await ready();
    fireEvent.click(screen.getByRole("button", { name: "Save as new" }));
    expect(screen.getByText("Give the scenario a name.")).toBeInTheDocument();
    expect(api.createGradeScenario).not.toHaveBeenCalled();
  });

  it("shows the server's reason when a save is refused, and keeps the list as it was", async () => {
    vi.mocked(api.createGradeScenario).mockRejectedValue({ response: { data: { error: 'You already have a scenario called "Plan A" for this module' } } });
    vi.mocked(api.fetchGradeScenarios).mockResolvedValue([scenario("Plan A")]);
    renderSection();
    await screen.findAllByText("Plan A");
    fireEvent.change(screen.getByLabelText("Scenario name"), { target: { value: "Plan A" } });
    fireEvent.click(screen.getByRole("button", { name: "Save as new" }));
    expect(await screen.findByRole("alert")).toHaveTextContent('You already have a scenario called "Plan A" for this module');
    expect(within(panel("Saved scenarios")).getAllByRole("listitem")).toHaveLength(1);
  });

  it("can't save when everything is marked", async () => {
    renderSection(moduleOf({ assessments: [assessment("Midterm", 100, { markPercent: 62.5 })] }));
    await ready();
    expect(screen.getByLabelText("Scenario name")).toBeDisabled();
    expect(screen.getByRole("button", { name: "Save as new" })).toBeDisabled();
    expect(screen.getByText("Everything is marked, so there is nothing left to imagine.", { selector: "p.text-xs" })).toBeInTheDocument();
  });

  it("can't save while the module's weights are wrong", async () => {
    renderSection(moduleOf({ assessments: [assessment("Midterm", 40, { markPercent: 62.5 }), assessment("Exam", 40)] }));
    await ready();
    expect(screen.getByRole("button", { name: "Save as new" })).toBeDisabled();
    expect(screen.getByText("Finish setting up this module's weights to save scenarios.")).toBeInTheDocument();
  });
});

// ── Loading, updating, renaming, deleting ────────────────────────────────

describe("working with saved scenarios", () => {
  const saved = [scenario("Cautious", { allMark: 40 }), scenario("Strong", { allMark: 80, marks: { Exam: 90 } })];

  beforeEach(() => {
    vi.mocked(api.fetchGradeScenarios).mockResolvedValue(saved);
  });

  const loadButton = (name: string) => within(within(panel("Saved scenarios")).getByText(name).closest("li")!).getByRole("button", { name: "Load" });

  it("loads a scenario into the what-if", async () => {
    renderSection();
    await screen.findAllByText("Strong");
    fireEvent.click(loadButton("Strong"));
    expect(slider()).toHaveValue("80");
    expect(within(panel("What if?")).getByLabelText("What-if mark for Exam")).toHaveValue(90);
    expect(within(panel("Saved scenarios")).getByText("Loaded")).toBeInTheDocument();
  });

  it("loads a scenario with only a general mark in the simple mode", async () => {
    renderSection();
    await screen.findAllByText("Cautious");
    fireEvent.click(loadButton("Cautious"));
    expect(slider()).toHaveValue("40");
    expect(within(panel("What if?")).getByRole("radio", { name: "Same mark on everything left" })).toBeChecked();
  });

  it("offers to update the loaded scenario once the what-if changes, and saves it", async () => {
    vi.mocked(api.updateGradeScenario).mockResolvedValue(scenario("Cautious", { allMark: 55 }));
    renderSection();
    await screen.findAllByText("Cautious");
    fireEvent.click(loadButton("Cautious"));
    expect(screen.queryByRole("button", { name: /^Update/ })).toBeNull(); // nothing changed yet
    fireEvent.change(slider(), { target: { value: "55" } });
    expect(within(panel("What if?")).getByText("Hypothetical — not saved")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Update “Cautious”" }));
    await waitFor(() => expect(api.updateGradeScenario).toHaveBeenCalledWith("Cautious", { allMark: 55, marks: {} }));
    await waitFor(() => expect(screen.queryByRole("button", { name: /^Update/ })).toBeNull());
  });

  it("renames a scenario without sending its marks", async () => {
    vi.mocked(api.updateGradeScenario).mockResolvedValue(scenario("Cautious", { name: "Careful", allMark: 40 }));
    renderSection();
    await screen.findAllByText("Cautious");
    fireEvent.click(screen.getByRole("button", { name: "Rename Cautious" }));
    fireEvent.change(screen.getByLabelText("New name for Cautious"), { target: { value: "Careful" } });
    fireEvent.click(screen.getByRole("button", { name: "Save name" }));
    await waitFor(() => expect(api.updateGradeScenario).toHaveBeenCalledWith("Cautious", { name: "Careful" }));
    expect(await within(panel("Saved scenarios")).findByText("Careful")).toBeInTheDocument();
  });

  it("can cancel a rename", async () => {
    renderSection();
    await screen.findAllByText("Cautious");
    fireEvent.click(screen.getByRole("button", { name: "Rename Cautious" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel renaming" }));
    expect(screen.queryByLabelText("New name for Cautious")).toBeNull();
    expect(api.updateGradeScenario).not.toHaveBeenCalled();
  });

  it("deletes a scenario after confirming, and says the recorded marks are safe", async () => {
    vi.mocked(api.deleteGradeScenario).mockResolvedValue(undefined);
    renderSection();
    await screen.findAllByText("Cautious");
    fireEvent.click(screen.getByRole("button", { name: "Delete Cautious" }));
    expect(await screen.findByText(/Your recorded marks aren't affected/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Delete scenario" }));
    await waitFor(() => expect(api.deleteGradeScenario).toHaveBeenCalledWith("Cautious"));
    await waitFor(() => expect(within(panel("Saved scenarios")).queryByText("Cautious")).toBeNull());
    expect(within(panel("Saved scenarios")).getByText("Strong")).toBeInTheDocument();
  });

  it("keeps a scenario when the confirmation is cancelled", async () => {
    renderSection();
    await screen.findAllByText("Cautious");
    fireEvent.click(screen.getByRole("button", { name: "Delete Cautious" }));
    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
    expect(api.deleteGradeScenario).not.toHaveBeenCalled();
    expect(within(panel("Saved scenarios")).getByText("Cautious")).toBeInTheDocument();
  });

  it("unloads a scenario that is deleted while loaded", async () => {
    vi.mocked(api.deleteGradeScenario).mockResolvedValue(undefined);
    renderSection();
    await screen.findAllByText("Strong");
    fireEvent.click(loadButton("Strong"));
    fireEvent.click(screen.getByRole("button", { name: "Delete Strong" }));
    fireEvent.click(await screen.findByRole("button", { name: "Delete scenario" }));
    await waitFor(() => expect(within(panel("Saved scenarios")).queryByText("Loaded")).toBeNull());
  });
});

// ── Comparison ───────────────────────────────────────────────────────────

describe("comparing scenarios", () => {
  const rowOf = (name: string) => within(panel("Compare scenarios")).getByRole("rowheader", { name: new RegExp(name) }).closest("tr")!;

  it("projects each scenario and judges it against the target", async () => {
    vi.mocked(api.fetchGradeScenarios).mockResolvedValue([scenario("Strong", { allMark: 80 }), scenario("Weak", { allMark: 40 })]);
    renderSection();
    await screen.findAllByText("Strong");
    expect(rowOf("Strong")).toHaveTextContent("73.0%"); // 25 + 0.6 * 80
    expect(rowOf("Strong")).toHaveTextContent("Meets target, 13.0 to spare");
    expect(rowOf("Weak")).toHaveTextContent("49.0%"); // 25 + 0.6 * 40
    expect(rowOf("Weak")).toHaveTextContent("Short by 11.0");
  });

  it("shows an incomplete scenario as incomplete, not as a low mark", async () => {
    vi.mocked(api.fetchGradeScenarios).mockResolvedValue([scenario("Partial", { allMark: null, marks: { Exam: 90 } })]);
    renderSection();
    await screen.findAllByText("Partial");
    expect(rowOf("Partial")).toHaveTextContent("Incomplete: 20% has no what-if mark");
    expect(rowOf("Partial")).toHaveTextContent("—");
  });

  it("notes a saved mark that no longer applies because the work has been marked", async () => {
    vi.mocked(api.fetchGradeScenarios).mockResolvedValue([scenario("Stale", { allMark: 60, marks: { Midterm: 10 } })]);
    renderSection();
    await screen.findAllByText("Stale");
    expect(rowOf("Stale")).toHaveTextContent("1 mark no longer applies");
    expect(rowOf("Stale")).toHaveTextContent("61.0%"); // the real Midterm mark stands: 25 + 0.6 * 60
  });

  it("asks for a target when there isn't one", async () => {
    vi.mocked(api.fetchGradeScenarios).mockResolvedValue([scenario("Plan", { allMark: 80 })]);
    renderSection(moduleOf({ targetMark: null }));
    await screen.findAllByText("Plan");
    expect(within(panel("Compare scenarios")).getByText("Set a target to see which scenarios reach it.")).toBeInTheDocument();
    expect(rowOf("Plan")).toHaveTextContent("No target set");
  });

  it("follows the what-if as it's edited, before anything is saved", async () => {
    renderSection();
    await ready();
    fireEvent.change(slider(), { target: { value: "100" } });
    expect(rowOf("What if\\? as it stands")).toHaveTextContent("85.0%"); // 25 + 60
    fireEvent.change(slider(), { target: { value: "0" } });
    expect(rowOf("What if\\? as it stands")).toHaveTextContent("25.0%");
  });
});

// ── Loading problems ─────────────────────────────────────────────────────

describe("when scenarios can't be loaded", () => {
  it("says so, still lets the student use the what-if, and retries", async () => {
    vi.mocked(api.fetchGradeScenarios).mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce([scenario("Plan A")]);
    renderSection();
    expect(await screen.findByText(/Couldn't load your saved scenarios/)).toBeInTheDocument();
    expect(panel("What if?")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await within(panel("Saved scenarios")).findByText("Plan A")).toBeInTheDocument();
  });
});
