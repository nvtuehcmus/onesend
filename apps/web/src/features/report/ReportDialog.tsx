import type { ReportReason } from "@onesend/shared/contract";
import { deriveLinkAccess, normalizeSessionCode, toBase64Url } from "@onesend/shared/protocol";
import type { Bytes } from "@onesend/shared/protocol";
import type { FormEvent } from "react";
import { useEffect, useState } from "react";

import {
  Alert,
  Button,
  Checkbox,
  Field,
  Modal,
  Select,
  TextArea,
  TextInput,
} from "../../components/ui";
import { api } from "../../lib/api";
import { withBotCheck } from "../../lib/clearance";
import { errorText } from "../../lib/errors";
import { useI18n } from "../../lib/i18n";
import { loadSession } from "../../lib/store";

const REASONS: readonly ReportReason[] = ["malware", "illegal", "phishing", "copyright", "other"];

/**
 * The abuse report form. The service cannot inspect a session, so this is how
 * it learns that one is being misused.
 */
export function ReportDialog({
  open,
  code: currentCode,
  onClose,
}: {
  open: boolean;
  /** The session the person is looking at, if any. */
  code: string | null;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const [code, setCode] = useState(currentCode ?? "");
  const [reason, setReason] = useState<ReportReason>("malware");
  const [details, setDetails] = useState("");
  const [contact, setContact] = useState("");
  // Proof of access can be derived only from a link secret this device holds.
  const [linkSecret, setLinkSecret] = useState<Bytes | null>(null);
  const [attachProof, setAttachProof] = useState(true);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setCode(currentCode ?? "");
    setSent(false);
    setError(null);
    setLinkSecret(null);
    if (currentCode) {
      loadSession(currentCode).then(
        (stored) => setLinkSecret(stored?.handle.linkSecret ?? null),
        () => setLinkSecret(null),
      );
    }
  }, [open, currentCode]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const normalized = normalizeSessionCode(code);
    if (!normalized) {
      setError(t("enter.invalidCode"));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      let proof: string | null = null;
      if (attachProof && linkSecret && normalized === currentCode) {
        proof = toBase64Url((await deriveLinkAccess(linkSecret)).accessToken);
      }
      await withBotCheck(() =>
        api.report({ code: normalized, reason, details, contact, accessToken: proof }),
      );
      setSent(true);
    } catch (failure) {
      setError(errorText(t, failure));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open={open} title={t("report.title")} onClose={onClose}>
      {sent && (
        <div className="space-y-4">
          <Alert tone="info">{t("report.sent")}</Alert>
          <Button onClick={onClose}>{t("common.close")}</Button>
        </div>
      )}
      {!sent && (
        <form onSubmit={(event) => void submit(event)} className="space-y-4">
          <p>{t("report.lead")}</p>
          <Field label={t("report.code")}>
            <TextInput
              name="report-code"
              inputMode="numeric"
              maxLength={9}
              value={code}
              onChange={(event) => setCode(event.target.value)}
              className="font-mono"
            />
          </Field>
          <Field label={t("report.reason")}>
            <Select
              name="report-reason"
              value={reason}
              onChange={(event) => setReason(event.target.value as ReportReason)}
            >
              {REASONS.map((value) => (
                <option key={value} value={value}>
                  {t(`report.reason.${value}`)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t("report.details")}>
            <TextArea
              name="report-details"
              maxLength={4000}
              value={details}
              onChange={(event) => setDetails(event.target.value)}
            />
          </Field>
          <Field label={t("report.contact")}>
            <TextInput
              name="report-contact"
              maxLength={320}
              value={contact}
              onChange={(event) => setContact(event.target.value)}
            />
          </Field>
          {linkSecret && (
            <Checkbox
              name="report-proof"
              label={t("report.proof")}
              hint={t("report.proofHelp")}
              checked={attachProof}
              onChange={(event) => setAttachProof(event.target.checked)}
            />
          )}
          {error && <Alert>{error}</Alert>}
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={onClose}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" disabled={busy}>
              {t("report.submit")}
            </Button>
          </div>
        </form>
      )}
    </Modal>
  );
}
