export function trimContextDuties(parsed) {
  const context = new Set(["off", "training", "sim", "sby", "office"]);
  parsed.duties = (parsed.duties || []).filter(
    (duty) => !context.has(duty.category) && !duty.evidence?.baseReturnOnly
  );
  return parsed;
}
