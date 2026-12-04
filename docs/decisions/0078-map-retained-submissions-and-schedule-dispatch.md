# ADR 0078: Map retained submissions and schedule dispatch

- Status: Proposed for verification
- Date: 2026-12-04
- Brief sections: C7 ingestion and mapping, C8 tenant isolation, C11 Phase 2

## Decision

Use envelope version 2 on the namespaced submission REST resource to couple a
mapping-capable Salesforce deployment to the service scheduler. Version 1 retains
receipt semantics. Version 2 first stores the raw File and normalizes the Answer
graph, returning `received`. Replaying the attested identity runs the mapper
against the retained, version-scoped graph in a separate transaction. This keeps
receipt and target writes from spending the same Apex governor budget.

Lock the Submission and re-read its state before planning targets. Target object
and field names come from the published configuration and resolve through Describe
with user-mode reads and writes. There is one main record and a record for each
normalized repeat instance of an applicable repeat mapping. A child receives the
parent record from the same or nearest enclosing repeat. Field rules can read a
question in their current or an enclosing scope, or a configured constant.
Same-version and ancestry checks precede writes. Parent links, record type and
submission stamps have exclusive field ownership. The namespace comes from
Salesforce type metadata for the owned-object exclusion and from the tenant
connection for the REST URL.

Plan before DML, write in dependency order and commit each mapped status and main
record identity with its targets. On DML refusal, the batch rolls back its target
writes. A lone refused item records a bounded failure code and retains its raw
File and Answers. A group refusal retries and subsequent claims isolate the
remaining rows. Definition or value refusals can be attributed without writing
targets. Only `mapped` acknowledges a relay. The `Received` result is a normal
protocol step and keeps it queued.

Enable the service timer with `SUBMISSION_DISPATCH_ENABLED=true` after deploying
the mapping-capable Apex. Default is off. The timer scans up to four due tenants
per tick using a UUID cursor, queries only tenant identifiers and stops before
database shutdown. Existing claim locks, lease fencing and credential-time tuple
validation remain the authorization and concurrency controls. The claim reserves
conservative wire bytes before it increments attempts and isolates third and
later attempts to contain repeated batch failures.

## Consequences and verification

This bundle covers main records, repeat children, supported scalar transforms,
bounded mapping refusals, replay, and scheduler composition. Reference lookups,
arbitrary external-ID writes, Collector and Task stamps, media, the public
OpenRosa boundary, and the operator remap path require their corresponding
contracts. Unsupported stored rules fail before target DML. The mapper returns
fixed codes, and a rollback retains the evidence for the error view. No C10 or
Phase 2 verdict is claimed. The synthetic transaction and transport tests are
regressions; real form and request-budget evidence belongs to the phase gate.

New verifier notes use PR-scoped IDs such as `PR-<number>-N1`. Existing IDs retain
their original names. Note Z remains in the harness ledger.
