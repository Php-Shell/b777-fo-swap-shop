export function trimContextDuties(parsed) {
  const duties = parsed.duties || [];
  const context = new Set(["off", "training", "sim", "sby", "office"]);
  const indices = duties
    .map((duty, index) => (context.has(duty.category) ? -1 : index))
    .filter((index) => index >= 0);
  if (!indices.length) return parsed;
  const first = indices[0];
  const last = indices[indices.length - 1];
  parsed.duties = duties.filter((duty, index) => {
    if (!context.has(duty.category)) return true;
    return indices.length > 1 && index > first && index < last;
  });
  return parsed;
}
