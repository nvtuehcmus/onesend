import { database } from "../../modules/database";
import type { ReportRequest } from "../../shared/contract";
import { log } from "../../shared/log";
import { SessionDirectory } from "../session/session.repository";
import { AbuseRepository } from "./abuse.repository";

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
