import { FeedbackForm, FeedbackUserMenuButton } from "@/components/feedbackKit/FeedbackModal";
import { FEEDBACK_PRODUCT_ID } from "@/lib/site/feedback";
import { SUPPORT_EMAIL, SUPPORT_EMAIL_HREF } from "@/lib/site/support";
import "./family-history-feedback.css";

const formProps = {
  sourceProductId: FEEDBACK_PRODUCT_ID,
  supportEmail: SUPPORT_EMAIL,
  supportHref: SUPPORT_EMAIL_HREF,
} as const;

export function FamilyHistoryFeedbackForm({ source }: { source: "feedback" | "support" }) {
  return (
    <div className={`family-history-feedback ${source === "feedback" ? "fh-feedback-page" : ""} min-w-0 rounded-xl border border-border bg-card p-4 sm:p-6`}>
      <FeedbackForm {...formProps} sourceRouteKey={source} initialKind={source === "support" ? "support" : "general"} />
    </div>
  );
}

/** The menu's feedback row. The form opens over the menu, so nobody loses their place. */
export function AccountFeedback() {
  return (
    <div className="family-history-feedback">
      <FeedbackUserMenuButton
        {...formProps}
        sourceRouteKey="account-menu"
        triggerLabel="Give us feedback"
        triggerClassName="account-feedback-row"
        subline={false}
      />
    </div>
  );
}
