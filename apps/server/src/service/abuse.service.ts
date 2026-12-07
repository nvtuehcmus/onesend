import type { ReportRequest } from "@onesend/shared/contract";

import { log } from "../shared/log";
import { SessionDirectory } from "../repository/session.repository";
import { AbuseRepository } from "../repository/abuse.repository";
import { database } from "../shared/database";

/**
 * Takes abuse reports. The service cannot look inside a session, so a report
 * is the only way it learns about harmful content. A reporter may attach the
 * access token of the session; a token that matches marks the report as
 * verified, which separates people who saw the content from guesses.
 */
export class AbuseService {
  private readonly reports: AbuseRepository;
  private readonly directory: SessionDirectory;

  constructor(private readonly env: Env) {
    this.reports = new AbuseRepository(database(env));
    this.directory = new SessionDirectory(database(env));
  }

  async report(request: ReportRequest, ipHash: string): Promise<void> {
    const known = await this.directory.findLive(request.code);
    let verified = false;
    if (known !== null && request.accessToken !== null) {
      verified = await this.env.SESSIONS.getByName(request.code).verifyAccess(request.accessToken);
    }

    await this.reports.insert({
      id: crypto.randomUUID(),
      code: request.code,
      sessionUid: known?.uid ?? null,
      reason: request.reason,
      details: request.details,
      contact: request.contact,
      verified,
      reporterIpHash: ipHash,
      createdAt: Date.now(),
    });
    log.info("abuse.reported", {
      code: request.code,
      reason: request.reason,
      verified,
      known: known !== null,
    });
  }
}
