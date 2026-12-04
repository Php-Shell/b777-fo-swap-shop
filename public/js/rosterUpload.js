import { api } from "./api.js";
import { openBusy, setButtonBusy } from "./busy.js";
import { errorText, toast } from "./ui.js";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitForRoster(sourceIds, busy) {
  const started = Date.now();
  while (Date.now() - started < 3 * 60 * 1000) {
    try {
      const data = await api.get("/api/my-roster");
      const rosters = data.rosters || [];
      const matched = sourceIds
        .map((id) => rosters.find((roster) => roster.sourceId === id))
        .filter(Boolean);
      const allDone = sourceIds.every((id) => {
        const row = rosters.find((roster) => roster.sourceId === id);
        if (!row) return false;
        return (
          !["queued", "processing"].includes(row.sourceStatus) &&
          !["queued", "processing"].includes(row.status)
        );
      });
      if (allDone) {
        return {
          failed: matched.some(
            (roster) => roster.sourceStatus === "error" || roster.status === "error"
          ),
          needsReview: matched.some(
            (roster) =>
              roster.sourceStatus === "needs_review" ||
              roster.status === "needs_review" ||
              !(roster.duties || []).length
          )
        };
      }
      const elapsed = Math.round((Date.now() - started) / 1000);
      busy.update({
        message: "Local OCR is reading your roster.",
        detail: `Elapsed ${elapsed}s. You can continue in the background if it takes longer.`,
        indeterminate: true,
        progress: 45
      });
    } catch {
      busy.update({ detail: "Waiting for the processing queue…" });
    }
    await sleep(1500);
  }
  return { timedOut: true };
}

export async function uploadRosterFiles({
  files,
  caption,
  button,
  onUploaded,
  onError
}) {
  if (!files.length) return;
  const sourceIds = [];
  let dismissed = false;
  let closed = false;
  setButtonBusy(button, true, "Uploading…");
  const busy = openBusy({
    title:
      files.length === 1 ? "Uploading your roster" : `Uploading ${files.length} roster images`,
    message: "Sending the image securely to your private storage.",
    detail: "Nothing is shared with the group.",
    progress: 2,
    indeterminate: false,
    dismissible: false,
    onDismiss: () => {
      dismissed = true;
      closed = true;
    }
  });

  try {
    for (let index = 0; index < files.length; index += 1) {
      const form = new FormData();
      form.append("kind", "personal");
      form.append("image", files[index]);
      form.append("caption", caption);
      const data = await api.uploadWithProgress("/api/uploads", form, (percent) => {
        const overall = Math.round(((index + percent / 100) / files.length) * 40);
        busy.update({
          progress: overall,
          message: `Uploading image ${index + 1} of ${files.length}…`,
          detail: `${percent}% of this image`
        });
      });
      if (data?.sourceId) sourceIds.push(data.sourceId);
      busy.update({ progress: Math.round(((index + 1) / files.length) * 40) });
    }

    busy.update({
      title: "Reading your roster",
      message: "Local OCR is checking the dates, routes, and staff numbers.",
      detail: "This usually takes a few seconds. You can continue in the background if it takes longer.",
      progress: 45,
      indeterminate: true,
      dismissible: true
    });

    const result = await waitForRoster(sourceIds, busy);
    closed = busy.isClosed() || dismissed;
    if (result.timedOut) {
      if (!closed) busy.close();
      toast("Roster is still processing. It will appear in My roster when it is ready.");
      await onUploaded?.(result);
      return;
    }
    if (!closed) {
      busy.finish({
        title: result.failed
          ? "Roster could not be read"
          : result.needsReview
            ? "Roster needs a quick review"
            : "Roster ready",
        message: result.failed
          ? "Open My roster to check the image or upload a clearer screenshot."
          : result.needsReview
            ? "Open My roster to check and correct the parsed duties."
            : "Your duties are ready in My roster.",
        detail: result.failed ? "" : "You can keep using the app while it is saved."
      });
    } else {
      toast(
        result.failed
          ? "Roster could not be read. Check it in My roster."
          : "Roster processed. Open My roster to review it.",
        result.failed ? "error" : "info"
      );
    }
    await onUploaded?.(result);
  } catch (error) {
    if (!busy.isClosed()) {
      busy.fail({
        title: "Upload could not finish",
        message: errorText(error),
        detail: "Check the image and try again."
      });
    } else {
      toast(errorText(error), "error");
    }
    onError?.(error);
  } finally {
    setButtonBusy(button, false);
  }
}
