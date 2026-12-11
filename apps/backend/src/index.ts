import app from "./app.js";
import { startDeletionPurge } from "./jobs/purgeDeletedAccounts.js";
import { startRecurringEntryGeneration } from "./jobs/recurringEntries.js";
import { startReminderPushes } from "./jobs/pushReminders.js";
import { isEmailConfigured } from "./utils/email.js";

const PORT = process.env.PORT || 3000;

app.listen(PORT, () => {
  console.log(`Backend running on http://localhost:${PORT}`);
  if (process.env.NODE_ENV === "production" && !isEmailConfigured()) {
    console.warn(
      "[email] No email provider is configured (BREVO_API_KEY, RESEND_API_KEY or GMAIL_USER + GMAIL_APP_PASSWORD). " +
        "New accounts will be auto-verified and password-reset emails will not be sent."
    );
  }
  startDeletionPurge();
  startRecurringEntryGeneration();
  startReminderPushes();
});
