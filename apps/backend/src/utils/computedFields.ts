type Field = { id: string; type: string; formula: string | null };

const REFERENCE = /\{([a-zA-Z0-9-]+)\}/g;

const referencesOf = (formula: string) => [...formula.matchAll(REFERENCE)].map((match) => match[1]);

/**
 * Formulas use {field-id} placeholders, e.g. "({hours} * {rate})". A
 * placeholder may name another computed field, which is worked out first —
 * always from this calculation, never from a value stored earlier, which may
 * be stale. `targets` limits the result to those fields (and whatever they
 * depend on); by default every computed field is calculated.
 *
 * A formula that cannot produce a number for these values — a division by
 * zero, most often, when a field it divides by is 0 or blank — is left out of
 * the result instead of throwing, and so is every computed field that depends
 * on it. The caller stores no value for a field that is left out. Throwing
 * here used to reject the whole entry, so one optional field could stop a
 * student saving their work (audit 2026-12-11, H2).
 */
export function calculateComputedValues(fields: Field[], values: Record<string, unknown>, targets?: string[]) {
  const computed = new Map(fields.filter((item) => item.type === "COMPUTED" && item.formula).map((item) => [item.id, item]));
  // null marks a field worked out and found to have no value.
  const calculated: Record<string, number | null> = {};

  const evaluate = (field: Field, visiting: Set<string>): number | null => {
    if (field.id in calculated) return calculated[field.id];
    if (visiting.has(field.id)) throw new Error(`Formula for ${field.id} refers back to itself`);
    visiting.add(field.id);
    let dependencyMissing = false;
    const expression = field.formula!.replace(REFERENCE, (_token, fieldId: string) => {
      const dependency = computed.get(fieldId);
      if (dependency) {
        const result = evaluate(dependency, visiting);
        if (result === null) {
          dependencyMissing = true;
          return "0";
        }
        return String(result);
      }
      const value = Number(values[fieldId] ?? 0);
      return Number.isFinite(value) ? String(value) : "0";
    });
    visiting.delete(field.id);
    if (!/^[0-9+\-*/().\s]+$/.test(expression)) throw new Error(`Invalid formula for ${field.id}`);
    if (dependencyMissing) {
      calculated[field.id] = null;
      return null;
    }
    // Safe after the character whitelist: no names, property access, or calls are possible.
    const result = Function(`"use strict"; return (${expression})`)();
    calculated[field.id] = typeof result === "number" && Number.isFinite(result) ? result : null;
    return calculated[field.id];
  };

  for (const field of computed.values()) {
    if (!targets || targets.includes(field.id)) evaluate(field, new Set());
  }
  const results: Record<string, number> = {};
  for (const [id, value] of Object.entries(calculated)) {
    if (value !== null && (!targets || targets.includes(id))) results[id] = value;
  }
  return results;
}

/**
 * The computed fields that have a formula but no result in `computedValues`:
 * those whose formula could not be worked out for this entry. An update
 * clears them, so an old result never outlives the numbers it came from.
 */
export function uncomputedFields(fields: Field[], computedValues: Record<string, number>): string[] {
  return fields
    .filter((field) => field.type === "COMPUTED" && field.formula && !(field.id in computedValues))
    .map((field) => field.id);
}

/**
 * The computed fields whose results change when `fieldId` changes: the field
 * itself if it is computed, plus every computed field that uses it, directly
 * or through other computed fields.
 */
export function affectedComputedFields(fieldId: string, fields: Field[]): string[] {
  const computed = fields.filter((field) => field.type === "COMPUTED" && field.formula);
  const affected = new Set(computed.some((field) => field.id === fieldId) ? [fieldId] : []);
  const pending = [fieldId];
  while (pending.length > 0) {
    const changed = pending.pop()!;
    for (const field of computed) {
      if (!affected.has(field.id) && referencesOf(field.formula!).includes(changed)) {
        affected.add(field.id);
        pending.push(field.id);
      }
    }
  }
  return [...affected];
}

/**
 * `selfId` is the computed field being edited, if it already exists: it may
 * not use itself, directly or through other computed fields.
 */
export function validateFormula(formula: string, fields: Field[], selfId?: string) {
  const byId = new Map(fields.map((field) => [field.id, field]));
  for (const id of referencesOf(formula)) {
    const field = byId.get(id);
    if (id === selfId || !field || (field.type !== "NUMBER" && field.type !== "COMPUTED")) {
      throw new Error("Computed formulas may only reference other numeric or computed fields using {field-id}");
    }
  }
  const expression = formula.replace(REFERENCE, "1");
  if (!expression || !/^[0-9+\-*/().\s]+$/.test(expression)) throw new Error("Formula may only contain numbers, arithmetic operators, parentheses, and {field-id} references");
  // The characters alone allow "{a} +" or "(1", which would then fail on
  // every entry saved to the project. Compiling (not running) catches those.
  try {
    Function(`"use strict"; return (${expression})`);
  } catch {
    throw new Error("That formula is incomplete or malformed — check its operators and parentheses");
  }

  if (!selfId) return;
  // Walk everything this formula reaches; coming back to selfId is a loop.
  const pending = referencesOf(formula);
  const seen = new Set<string>();
  while (pending.length > 0) {
    const id = pending.pop()!;
    if (id === selfId) throw new Error("This formula would make computed fields depend on each other in a loop");
    if (seen.has(id)) continue;
    seen.add(id);
    const field = byId.get(id);
    if (field?.type === "COMPUTED" && field.formula) pending.push(...referencesOf(field.formula));
  }
}
