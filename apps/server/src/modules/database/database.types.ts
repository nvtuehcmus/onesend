export interface StatementResult<Row> {
  results: Row[];
  meta: {
    changes: number;
  };
}
