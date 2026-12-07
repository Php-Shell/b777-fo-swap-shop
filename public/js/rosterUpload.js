import { api } from "./api.js";
import { openBusy, setButtonBusy } from "./busy.js";
import { errorText, toast } from "./ui.js";
import { haptic } from "./haptics.js";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitForRoster(sourceIds) {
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
        if (row.queueState === "dead") return true;
        if (row.queueState === "done") return true;
        if (row.queueState === "pending" || row.queueState === "running") return false;
        return (
          !["queued", "processing"].includes(row.sourceStatus) &&
          !["queued", "processing"].includes(row.status)
        );
      });
      if (allDone) {
        return {
          failed: matched.some(
            (roster) =>
              roster.sourceStatus === "error" ||
              roster.status === "error" ||
              roster.queueState === "dead"
          ),
          needsReview: matched.some(
            (roster) =>
              roster.sourceStatus === "needs_review" ||
              roster.status === "needs_review" ||
              !(roster.duties || []).length
          ),
          calendarRejected: matched.some((roster) => roster.calendarRejected)
        };
      }
    } catch {
      // Keep the same progress animation running while the queue is unavailable.
    }
    await sleep(1500);
  }
  return { timedOut: true };
}

function startReadingProgress(busy, start = 45) {
  const startedAt = Date.now();
  let shown = start;
  const tick = () => {
    if (busy.isClosed()) return;
    const elapsed = (Date.now() - startedAt) / 1000;
    const target = elapsed < 35 ? start + (95 - start) * (elapsed / 35) : 95;
    shown = Math.max(shown, Math.min(95, target));
    const slow = elapsed >= 40;
    busy.update({
      progress: shown,
      message: slow ? "Still reading your roster" : "Reading your roster",
      detail: slow
        ? "This is taking a little longer than usual. You can continue in the background and check My roster."
        : "Finding your flights, rest days, SIM sessions, and leave days. This should take 30–40 seconds."
    });
  };
  tick();
  const timer = setInterval(tick, 700);
  return { stop: () => clearInterval(timer) };
}

export async function uploadRosterFiles({
  files,
  caption,
  rosterMonth = "auto",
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
      form.append("rosterMonth", rosterMonth || "auto");
      const data = await api.uploadWithProgress("/api/uploads", form, (percent) => {
        const overall = Math.round(((index + percent / 100) / files.length) * 45);
        busy.update({
          progress: overall,
          message: `Uploading image ${index + 1} of ${files.length}…`,
          detail: `${percent}% of this image`
        });
      });
      if (data?.sourceId) sourceIds.push(data.sourceId);
      busy.update({ progress: Math.round(((index + 1) / files.length) * 45) });
    }

    busy.update({
      title: "Reading your roster",
      message: "Finding your flights, rest days, SIM sessions, and leave days.",
      detail: "This should take 30–40 seconds. You can keep using the app in the background.",
      progress: 45,
      indeterminate: false,
      dismissible: true
    });

    const progress = startReadingProgress(busy, 45);
    let result;
    try {
      result = await waitForRoster(sourceIds);
    } finally {
      progress.stop();
    }
    closed = busy.isClosed() || dismissed;
    haptic(
      result.timedOut
        ? "notification"
        : result.failed || result.calendarRejected
          ? "failure"
          : "success"
    );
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
          : result.calendarRejected
            ? "That is not a calendar view"
            : result.needsReview
              ? "Roster needs a quick review"
              : "Roster ready",
        message: result.failed
          ? "Open My roster to check the image or upload a clearer screenshot."
          : result.calendarRejected
            ? "Upload the calendar view of your roster app instead."
            : result.needsReview
              ? "Open My roster to check and correct the parsed duties."
              : "Your duties are ready in My roster.",
        detail: result.calendarRejected
          ? "Include the month header so dates can be read."
          : result.failed
            ? ""
            : "You can keep using the app while it is saved."
      });
    } else {
      toast(
        result.failed
          ? "Roster could not be read. Check it in My roster."
          : result.calendarRejected
            ? "That is not a calendar view. Upload the calendar view instead."
            : "Roster processed. Open My roster to review it.",
        result.failed ? "error" : "info"
      );
    }
    await onUploaded?.(result);
  } catch (error) {
    haptic("failure");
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
