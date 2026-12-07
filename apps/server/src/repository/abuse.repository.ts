export interface AbuseReport {
  id: string;
  code: string;
  /** The session the code named when the report arrived, if any. */
  sessionUid: string | null;
  reason: string;
  details: string;
  contact: string;
  /** The reporter proved they could enter the session. */
  verified: boolean;
  reporterIpHash: string;
  createdAt: number;
}

export class AbuseRepository {
  constructor(private readonly db: D1Database) {}

  async insert(report: AbuseReport): Promise<void> {
    let verified = 0;
    if (report.verified) verified = 1;
    await this.db
      .prepare(
        `INSERT INTO abuse_reports
           (id, code, session_uid, reason, details, contact, verified, reporter_ip_hash, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        report.id,
        report.code,
        report.sessionUid,
        report.reason,
        report.details,
        report.contact,
        verified,
        report.reporterIpHash,
        report.createdAt,
      )
      .run();
  }

  async deleteClosedBefore(cutoff: number): Promise<number> {
    const result = await this.db
      .prepare("DELETE FROM abuse_reports WHERE status = 'closed' AND closed_at < ?")
      .bind(cutoff)
      .run();
    return result.meta.changes;
  }
}
