import { z } from "zod";

// My Grades 2.0, Feature B (saved what-if scenarios). Zod checks each field on
// its own; the controller checks the marks against the module's assessments,
// which needs the database.

/** The most scenarios one module can hold: plenty to compare, too few to be a dumping ground. */
export const MAX_SCENARIOS_PER_MODULE = 20;

/** The most individual marks one scenario can hold. A module has far fewer assessments than this. */
const MAX_MARKS = 200;

const atMostTwoDecimals = (value: number) => Math.abs(value * 100 - Math.round(value * 100)) < 1e-6;

const percent = (label: string) =>
  z
    .number({ message: `${label} must be a number` })
    .min(0, `${label} must be between 0 and 100`)
    .max(100, `${label} must be between 0 and 100`)
    .refine(atMostTwoDecimals, { message: `${label} can have at most two decimal places` });

const fields = {
  name: z.string({ message: "name is required" }).trim().min(1, "name is required").max(80, "name can be at most 80 characters"),
  allMark: percent("allMark").nullable(),
  marks: z
    .record(z.string(), percent("each mark"), { message: "marks must map assessment ids to marks" })
    .refine((marks) => Object.keys(marks).every((id) => z.uuid().safeParse(id).success), {
      message: "marks must be keyed by assessment id",
    })
    .refine((marks) => Object.keys(marks).length <= MAX_MARKS, { message: `a scenario can hold at most ${MAX_MARKS} marks` }),
};

export const createScenarioSchema = z.object({
  name: fields.name,
  allMark: fields.allMark.optional(),
  marks: fields.marks.optional(),
});

export const updateScenarioSchema = z
  .object({
    name: fields.name.optional(),
    allMark: fields.allMark.optional(),
    marks: fields.marks.optional(),
  })
  .refine((value) => Object.values(value).some((field) => field !== undefined), { message: "Nothing to update" });
