export const migration = `
CREATE TABLE IF NOT EXISTS settings(clock int, watermark int, seed int);
CREATE TABLE IF NOT EXISTS merchant(k text PRIMARY KEY, amount bigint CHECK(amount>0), currency text NOT NULL, eligible boolean NOT NULL, fault text NOT NULL,created int NOT NULL);
CREATE TABLE IF NOT EXISTS outbox(k text PRIMARY KEY REFERENCES merchant, state text NOT NULL, due int NOT NULL);
CREATE INDEX IF NOT EXISTS due_idx ON outbox(state,due);
CREATE TABLE IF NOT EXISTS attempts(seq serial PRIMARY KEY,k text REFERENCES outbox, tick int, fault text, result text, payload jsonb, recovery boolean);
CREATE INDEX IF NOT EXISTS trace_idx ON attempts(k,seq);
-- The destination deliberately has no source foreign key.
CREATE TABLE IF NOT EXISTS receipts(k text PRIMARY KEY,amount bigint NOT NULL,currency text NOT NULL,tick int NOT NULL);
CREATE TABLE IF NOT EXISTS audits(id serial PRIMARY KEY,k text,tick int,decision text,prior text,final text);
CREATE INDEX IF NOT EXISTS audits_idx ON audits(k,id);
CREATE OR REPLACE VIEW findings AS
WITH history AS (
 SELECT k,count(*)::int AS tries, bool_or(result='Conflict') AS conflict FROM attempts GROUP BY k
), evidence AS (
 SELECT coalesce(m.k,r.k) k,m.amount::int,m.currency,m.eligible,m.fault,m.created,o.state,o.due,
 r.amount::int observed,r.currency seen,r.tick received, coalesce(h.tries,0) tries,clock,watermark,
 CASE WHEN r.k IS NOT NULL AND m.eligible IS NOT TRUE THEN 'Unexpected'
 WHEN NOT m.eligible THEN 'Excluded'
 WHEN h.conflict THEN 'Conflict'
 WHEN r.currency<>m.currency THEN 'Currency mismatch'
 WHEN r.amount<>m.amount THEN 'Value mismatch'
 WHEN o.state='Unknown' THEN 'Unknown outcome'
 WHEN o.state='Lost' THEN 'Lost acknowledgement'
 WHEN r.k IS NOT NULL THEN CASE WHEN o.state='Recovered' THEN 'Recovered' WHEN h.tries>1 THEN 'Duplicate attempt' ELSE 'Matched' END
 WHEN o.state='Dead' THEN 'Rejected'
 WHEN o.state='Committed' OR o.k IS NULL THEN 'Insufficient evidence'
 WHEN o.state='Queued' OR clock<m.created+watermark OR o.due>clock THEN 'Pending'
 ELSE 'Missing' END AS status
 FROM merchant m FULL JOIN receipts r ON r.k=m.k
 LEFT JOIN outbox o ON m.k=o.k LEFT JOIN history h ON h.k=m.k CROSS JOIN settings
)
SELECT *,CASE WHEN status IN ('Conflict','Unexpected','Insufficient evidence','Value mismatch','Currency mismatch','Unknown outcome') THEN 'Manual review'
 WHEN status='Excluded' THEN 'Skip'
 WHEN status='Lost acknowledgement' AND observed IS NOT NULL THEN 'Confirm receipt'
 WHEN observed IS NOT NULL THEN 'Already committed'
 WHEN status='Rejected' OR tries>=4 THEN 'Reject'
 WHEN status='Pending' THEN 'Defer'
 WHEN status='Missing' AND state='Retry' AND tries<4 THEN 'Replay'
 ELSE 'Manual review' END AS decision FROM evidence;`;
export const queries = {
  Reconciliation: "SELECT * FROM findings ORDER BY k",
  "Missing receipts":
    "SELECT m.* FROM merchant m LEFT JOIN receipts r USING(k) WHERE m.eligible AND r.k IS NULL ORDER BY k",
  "Repeated attempts":
    "SELECT k,count(*) AS requests FROM attempts GROUP BY k HAVING count(*)>1 ORDER BY k",
  "Unexpected effects":
    "SELECT r.* FROM receipts r LEFT JOIN merchant m USING(k) WHERE m.eligible IS NOT TRUE",
  "Money differences":
    "SELECT k,amount,currency,observed,seen FROM findings WHERE amount<>observed OR currency<>seen",
  "Retry distribution":
    "SELECT tries,count(*) AS events FROM findings WHERE eligible GROUP BY tries ORDER BY tries",
  Summary:
    "SELECT status,count(*) AS events FROM findings GROUP BY status ORDER BY events DESC",
  "Recovery decisions": "SELECT * FROM audits ORDER BY id DESC",
};
