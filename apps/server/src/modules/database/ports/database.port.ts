import type { StatementResult } from "../database.types";

export interface Database {
  prepare(sql: string): Statement;

  batch<Row>(statements: Statement[]): Promise<StatementResult<Row>[]>;
}

export interface Statement {
  bind(...values: unknown[]): Statement;

  first<Row>(): Promise<Row | null>;

  all<Row>(): Promise<StatementResult<Row>>;

  run(): Promise<StatementResult<unknown>>;
}
