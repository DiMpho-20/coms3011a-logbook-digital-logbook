import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { GradeAssessment, GradeModule } from "@logbook/shared";

vi.mock("../../api", () => ({
  fetchGradeModules: vi.fn(),
}));

import * as api from "../../api";
import GradeAnalyticsPage from "../GradeAnalyticsPage";

let n = 0;
const assessment = (over: Partial<GradeAssessment>): GradeAssessment => ({
  id: `a${++n}`,
  moduleId: "m",
  name: "Assessment",
  section: null,
  weight: 50,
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

const module = (code: string, year: number, semester: 1 | 2, assessments: GradeAssessment[], over: Partial<GradeModule> = {}): GradeModule => ({
  id: `${code}-${year}`,
  code,
  name: `${code} name`,
  academicYear: year,
  type: "SEMESTER",
  semester,
  semester1Weight: null,
  targetMark: null,
  createdAt: "",
  updatedAt: "",
  assessments,
  ...over,
});

const finished = (code: string, year: number, semester: 1 | 2, mark: number, over: Partial<GradeModule> = {}) =>
  module(code, year, semester, [assessment({ markPercent: mark }), assessment({ markPercent: mark })], over);

const inProgress = (code: string, year: number, semester: 1 | 2, mark: number) =>
  module(code, year, semester, [assessment({ markPercent: mark }), assessment({})]);

function renderPage() {
  return render(
    <MemoryRouter>
      <GradeAnalyticsPage />
    </MemoryRouter>
  );
}

const loaded = () => screen.findByRole("heading", { name: "Analytics" });

beforeEach(() => {
  vi.clearAllMocks();
});

describe("loading and empty states", () => {
  it("shows a loading state first", () => {
    vi.mocked(api.fetchGradeModules).mockReturnValue(new Promise(() => {}));
    renderPage();
    expect(screen.getByLabelText("Loading your analytics")).toBeInTheDocument();
  });

  it("invites the student to add modules when there are none", async () => {
    vi.mocked(api.fetchGradeModules).mockResolvedValue([]);
    renderPage();
    expect(await screen.findByText("Nothing to analyse yet")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Go to My Grades" })).toHaveAttribute("href", "/grades");
  });

  it("reports a failed load and retries", async () => {
    vi.mocked(api.fetchGradeModules).mockRejectedValueOnce(new Error("boom")).mockResolvedValueOnce([finished("A", 2026, 1, 70)]);
    renderPage();
    expect(await screen.findByText(/Failed to load your modules/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /retry|try again/i }));
    expect(await screen.findByText("Overall")).toBeInTheDocument();
    expect(api.fetchGradeModules).toHaveBeenCalledTimes(2);
  });
});

describe("with results", () => {
  const modules = [
    finished("COMS1", 2025, 1, 60),
    finished("COMS2", 2025, 1, 80),
    finished("COMS3", 2025, 2, 76),
    inProgress("COMS4", 2026, 1, 50),
  ];

  beforeEach(() => {
    vi.mocked(api.fetchGradeModules).mockResolvedValue(modules);
  });

  it("shows the finished average apart from the in-progress one", async () => {
    renderPage();
    await loaded();
    const overall = screen.getByRole("region", { name: "Overall" });
    // Finished: (60 + 80 + 76) / 3 = 72.0; including COMS4's provisional 50: 66.5.
    expect(within(overall).getByText("72.0%")).toBeInTheDocument();
    expect(within(overall).getByText("66.5%")).toBeInTheDocument();
    expect(within(overall).getByText(/Provisional: the average on work marked so far/)).toBeInTheDocument();
  });

  it("lists semester and year averages and labels unfinished ones as in progress", async () => {
    renderPage();
    await loaded();
    const periods = screen.getByRole("region", { name: "Semester and year averages" });
    expect(within(periods).getByRole("rowheader", { name: "2025 · Semester 1" })).toBeInTheDocument();
    expect(within(periods).getByRole("rowheader", { name: "2026 · Semester 1" })).toBeInTheDocument();
    const row = within(periods).getByRole("rowheader", { name: "2026 · Semester 1" }).closest("tr")!;
    expect(within(row).getByText(/In progress/)).toBeInTheDocument();
    expect(within(row).getByText("50.0%")).toBeInTheDocument();
  });

  it("shows the change between finished semesters, and leaves the unfinished one out", async () => {
    renderPage();
    await loaded();
    const trend = screen.getByRole("region", { name: "Trend across semesters" });
    const list = within(trend).getByRole("list", { name: /Change from one finished semester/ });
    expect(within(list).getAllByRole("listitem")).toHaveLength(2); // 2025 S1 and 2025 S2; 2026 S1 isn't finished
    expect(within(list).getByText(/Improved/)).toBeInTheDocument(); // 70 -> 76
    expect(within(list).queryByText(/2026/)).not.toBeInTheDocument();
  });

  it("marks in-progress modules in the chart and history", async () => {
    renderPage();
    await loaded();
    expect(screen.getAllByText(/COMS4 · 2026 \(in progress\)/).length).toBeGreaterThan(0);
    const history = screen.getByRole("region", { name: "Module history" });
    expect(within(history).getByText("In progress")).toBeInTheDocument();
    expect(within(history).getAllByText("Final")).toHaveLength(3);
  });

  it("names the strongest and weakest finished modules", async () => {
    renderPage();
    await loaded();
    const ranking = screen.getByRole("region", { name: "Strongest and weakest" });
    expect(within(ranking).getByText("Based on finished modules.")).toBeInTheDocument();
    expect(within(ranking).getByText("80.0%")).toBeInTheDocument(); // COMS2, strongest
    expect(within(ranking).getByText("60.0%")).toBeInTheDocument(); // COMS1, weakest
  });

  it("explains how the averages are calculated", async () => {
    renderPage();
    await loaded();
    fireEvent.click(screen.getByText("How are these averages calculated?"));
    expect(screen.getByText(/never treated as 0/)).toBeInTheDocument();
  });

  it("always carries the unofficial-estimate note", async () => {
    renderPage();
    await loaded();
    expect(screen.getByText(/unofficial estimate/)).toBeInTheDocument();
  });
});

describe("nothing finished yet", () => {
  it("shows no trend or finished average rather than zero", async () => {
    vi.mocked(api.fetchGradeModules).mockResolvedValue([inProgress("A", 2026, 1, 55)]);
    renderPage();
    await loaded();
    const overall = screen.getByRole("region", { name: "Overall" });
    expect(within(overall).getByText("No module is fully marked yet")).toBeInTheDocument();
    expect(within(overall).getByText("55.0%")).toBeInTheDocument(); // the provisional figure only
    expect(screen.getByText(/No semester is fully marked yet/)).toBeInTheDocument();
    expect(screen.getByText(/Needs at least two modules/)).toBeInTheDocument();
  });
});

describe("filters", () => {
  const modules = [finished("A", 2025, 1, 60), finished("B", 2026, 1, 80), finished("C", 2026, 2, 70)];

  beforeEach(() => {
    vi.mocked(api.fetchGradeModules).mockResolvedValue(modules);
  });

  it("narrows to an academic year", async () => {
    renderPage();
    await loaded();
    fireEvent.change(screen.getByLabelText("Academic year"), { target: { value: "2026" } });
    const overall = screen.getByRole("region", { name: "Overall" });
    expect(within(overall).getByText("75.0%")).toBeInTheDocument(); // (80 + 70) / 2
  });

  it("narrows to one module", async () => {
    renderPage();
    await loaded();
    fireEvent.change(screen.getByLabelText("Module"), { target: { value: "A" } });
    expect(within(screen.getByRole("region", { name: "Overall" })).getByText("60.0%")).toBeInTheDocument();
  });

  it("narrows to a semester", async () => {
    renderPage();
    await loaded();
    fireEvent.click(screen.getByRole("tab", { name: "Semester 2" }));
    expect(within(screen.getByRole("region", { name: "Overall" })).getByText("70.0%")).toBeInTheDocument();
  });

  it("offers every year and module the student has, and nothing else", async () => {
    renderPage();
    await loaded();
    const years = within(screen.getByLabelText("Academic year")).getAllByRole("option").map((o) => o.textContent);
    expect(years).toEqual(["All years", "2025", "2026"]);
    const codes = within(screen.getByLabelText("Module")).getAllByRole("option").map((o) => o.textContent);
    expect(codes).toEqual(["All modules", "A", "B", "C"]);
  });

  it("says so and lets the student clear the filters when nothing matches", async () => {
    renderPage();
    await loaded();
    fireEvent.change(screen.getByLabelText("Academic year"), { target: { value: "2025" } });
    fireEvent.click(screen.getByRole("tab", { name: "Semester 2" }));
    expect(screen.getByText("No modules match these filters")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    await waitFor(() => expect(screen.getByRole("region", { name: "Overall" })).toBeInTheDocument());
  });
});

describe("coursework and examinations", () => {
  it("explains what's needed when no assessment has a type", async () => {
    vi.mocked(api.fetchGradeModules).mockResolvedValue([finished("A", 2026, 1, 70)]);
    renderPage();
    await loaded();
    const panel = screen.getByRole("region", { name: "Coursework and examinations" });
    expect(within(panel).getByText(/Nothing to compare yet/)).toBeInTheDocument();
  });

  it("compares the two when a module has both marked", async () => {
    vi.mocked(api.fetchGradeModules).mockResolvedValue([
      module("A", 2026, 1, [
        assessment({ weight: 40, markPercent: 80, category: "COURSEWORK" }),
        assessment({ weight: 60, markPercent: 60, category: "EXAM" }),
      ]),
    ]);
    renderPage();
    await loaded();
    const panel = screen.getByRole("region", { name: "Coursework and examinations" });
    expect(within(panel).getAllByText("80.0%").length).toBeGreaterThan(0);
    expect(within(panel).getAllByText("60.0%").length).toBeGreaterThan(0);
    expect(within(panel).getByText("Coursework stronger")).toBeInTheDocument();
  });
});

describe("notes", () => {
  it("warns when a module's set-up is invalid and leaves it out of the figures", async () => {
    vi.mocked(api.fetchGradeModules).mockResolvedValue([
      finished("A", 2026, 1, 70),
      module("BAD", 2026, 1, [assessment({ weight: 30, markPercent: 90 })]),
    ]);
    renderPage();
    await loaded();
    expect(screen.getByText(/set-up problem/)).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Overall" })).getByText("70.0%")).toBeInTheDocument();
  });

  it("warns when a module was taken more than once", async () => {
    vi.mocked(api.fetchGradeModules).mockResolvedValue([finished("A", 2025, 1, 40), finished("A", 2026, 1, 65)]);
    renderPage();
    await loaded();
    expect(screen.getByText(/A was taken more than once/)).toBeInTheDocument();
    const history = screen.getByRole("region", { name: "Module history" });
    expect(within(history).getByText(/Taken 2 times/)).toBeInTheDocument();
    expect(within(history).getByText(/Improved/)).toBeInTheDocument();
  });
});
