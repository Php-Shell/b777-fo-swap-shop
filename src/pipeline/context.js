export function trimContextDuties(parsed, { keepSim = false } = {}) {
  const context = new Set(["off", "training", "sby", "office"]);
  if (!keepSim) context.add("sim");
  parsed.duties = (parsed.duties || []).filter(
    (duty) => !context.has(duty.category) && !duty.evidence?.baseReturnOnly
  );
  return parsed;
}
