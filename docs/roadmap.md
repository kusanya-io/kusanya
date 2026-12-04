# Delivery gates

Only Claude can close a phase by recording a verdict in `docs/verification-log.md`.
Bill relayed Claude's Phase 0 PASS in PR #3 review 5177252674 and the first Phase 1
unit PASS in PR #8 review 5194796568 (merged as `e97882d`). The question-tree unit
passed Claude verification and merged as `1ec8488`; its verification log merged
through PR #7. Mapping definitions passed PR #10 and merged as `f435129`; the log
merged through PR #11 as `f5f4eb1`. The bounded compiler passed PR #12 and merged
as `bff5791`; its log merged through PR #13 as `f8bf523`. Runtime regressions
passed PR #14 and merged as `6356a87`; log PR #15 merged as `bb292e6`.
The reviewer print unit passed PR #16 and merged as `fc64c38`; log PR #17
merged as `0f1b209`.
The authoring-interchange unit passed PR #18 and merged as `3caea7a`; log PR #19
merged as `e90b05e`. The strict XLSX adapter passed PR #20 and merged as `2a4a1f1`;
its log PR #21 merged as `209e380`. Publication target validation passed PR #23 and
merged as `b3db0c7`; its log PR #24 merged as `8467e95`. Field compatibility passed
PR #25 and merged as `96998ad`; its log PR #26 merged as `1e7c966`. Salesforce
Describe normalization passed PR #27 and merged as `fb66940`; its log PR #29 merged
as `76c9a20`, after log PR #28 merged as `b24d8a3`. Publication preflight passed PR
#30 and merged as `91dbe8d`; its log PR #31 merged as `aab1c19`. The content-addressed
publication package passed PR #32 and merged as `164f35b`; its log PR #33 merged as
`92ec5d3`. The automatic validation unit passed PR #34 and merged as `308ff7f`; its
log PR #35 merged as `aa80c5c`. The bounded Describe transport passed PR #36 and
merged as `f48d788`; log PR #37 merged as `d9fce7e`. Collect evidence and finding 60
were logged through PR #38 as `b62b8c9`. The Collect `instanceID` correction passed
in PR #40 and its log merged in PR #41. Scoped definition snapshots passed in PR
#42 and their log merged in PR #43. The atomic Salesforce publication commit passed
PR #44 and merged as `eebd88d`; log PR #45 merged as `9b44ad3`. The current unit
corrected finding 70's XForm instance namespace in PR #47, merged as `5879a56`;
log PR #48 merged as `b9f2f38`. The dynamic-repeat cardinality policy passed PR
#49 and merged as `9bb1afc`; log PR #50 merged as `e7861a1`. The current bounded
unit implements safe cancellation of superseded, zero-step Salesforce approval
waits under ADR 0030. The builder does not issue its own gate verdict.

| C11 phase | Deliverables                                                                | C10 acceptance tests                           |
| --------- | --------------------------------------------------------------------------- | ---------------------------------------------- |
| 0         | Repository, scratch definition, lint/test CI, Apex coverage >=85%, ADRs     | None assigned; foundation checks required      |
| 1         | Data model, compiler, XLSForm import/export, print view, CLI publish        | 10, 12                                         |
| 2         | Tenant relay, OpenRosa, Apex ingestion/mapping, media, retry/error handling | 1, 2, 3, 5, 6, 8, 14, 15                       |
| 3         | Jobs/tasks, collectors/assignment, prefill, dashboards, Enketo/links        | 4, 7, 13                                       |
| 4         | Lightning builder and publish/security checks                               | 9                                              |
| 5         | Migration, seven-form validation and cut-over runbook                       | 11                                             |
| 6         | Kotlin/JavaRosa Android client and richer task workflow                     | Earlier suite plus client/offline regressions  |
| 7         | Approved packaging, Azure release/deployment and user guides                | Full earlier suite plus release/restore checks |

All earlier acceptance tests run again at each gate. Unimplemented tests must be
reported as unimplemented, never represented by passing stubs or claimed from smoke
tests. The repository currently has only one worked example and an empty XLSForm
directory; additional fixtures are required before claiming the full migration suite.

Decisions still due before their corresponding implementation: exact Collect/Enketo
versions, tenant OAuth flow, XML/queue/transaction strategy,
API-call budget, storage drivers and measured Cobitech upload bandwidth. Packaging
choice and paid dependencies require Bill's approval under C12.

`ksny` is registered and, on 2026-11-09, linked through Salesforce's supported flow
to both approved Dev Hubs without a connected-app, PKCE, package or CI-secret
change. ADR 0072 activates project namespace `ksny`. The exact-head namespaced suite
must pass before namespaced claims and before the next phase gate (ADRs 0006/0008/0071).

## Phase 1 gate result and Phase 2 start

Phase 1 passed at PR #152 after exact-head C10.10 and C10.12 reproduction. The
implementation deliverables assigned to Phase 1 exist: the Salesforce data
model, deterministic XForm compiler, bounded edited-Kusanya XLSForm export/import,
reviewer print delivery and tenant-bound publish CLI. C10.10 was independently
reproduced on the exact PR #121 head under ADR 0061, and C10.12 was independently
reproduced from the exact PR #118 artifact in stock ODK Collect under ADR 0060.
Those results were rerun at the gate rather than carried forward.

Claude's Phase 1 verdict is recorded in the verification log with zero findings.
Notes 136, 137 and 140 remain informational evidence boundaries and note C remains
a non-blocking infrastructure limitation. Notes D-F from the gate are corrected by
the first Phase 2 unit.

ADR 0073 starts Phase 2 with the durable tenant-scoped raw-submission relay and the
C4 Submission/Answer/Error Log/Sync Log model. It mounts no OpenRosa route, performs
no mapping or media upload and claims no C10 acceptance test. Those capabilities
remain explicit later units before the Phase 2 gate.

ADR 0074 adds bounded internal dispatch orchestration: credential-time tuple
revalidation answers note L, expired-lease recovery and attempt fencing answer note
M, and a package-wide metadata ordering guard answers note N. The Apex ingestion
transport, scheduler and OpenRosa acknowledgement remain later units; this unit also
claims no C10 acceptance test.

ADR 0076 adds the C7 raw-XML normalization boundary: bounded structural parsing,
unknown-node retention, dynamic-repeat cardinality, typed Answer projections,
parent Answer links and a Parsed At idempotency marker. A malformed item cannot
roll back valid siblings, but remains retryable with its raw File retained. Target
mapping, Task/Collector resolution, media, remapping, OpenRosa and the scheduler
remain absent. The mapper and scheduler must land together so an accepted receipt
cannot be retried to the terminal attempt ceiling. No C10 acceptance test or Phase
2 gate is claimed.

ADR 0078 combines main and repeat target mapping with opt-in scheduler composition.
Receipt and target writes run in separate transactions through envelope version 2.
The service acknowledges only a mapped result. Media, reference and external-ID
resolution, Task and Collector identity, OpenRosa, and operator remapping still
need their corresponding units and acceptance evidence.

The first unit contains Folder/Form/Form Version and external namespace resolution.
The current unit adds Question trees, choices and stored skip rules, separate
Hint/Author Notes, the Current Version INSERT regression and external `__r`
resolution (note 25). It does not complete C3.6/.19 rendering/delivery guarantees.
ADRs 0010/0011 record scope, lifecycle gaps and note 24's future object-scoped read
policy. That policy must be implemented and effective-access tested before any
Phase 2 definition reader; this unit retains private sharing and no View All.
Finding 26 replaces unsupported self-lookup metadata restrictions with direct-delete
Apex protection and cascade/grouped-delete regressions. Notes 27/28 require future
compiler/delivery tests for Author Notes exclusion, rejection of a repeat counted
from its own subtree, and rejection of non-answerable skip-rule sources.

The mapping-definition unit (ADR 0013) adds Mapping/Field Mapping storage,
same-version parent dependencies, explicit constants, portable target names and
deletion/reverse-reference guards. It extends ADR 0011's future read allowlist to
these definitions without granting cross-owner access now. No mapping execution
or target schema validation is claimed. Note 30's observed undelete gaps and
notes 29/31's tool/CI hardening stay deferred to their appropriate reviewed units.

The first compiler unit (ADR 0014) implements neutral-bundle tree/choice/skip
validation and deterministic XML generation inside the service. It tests Author
Notes exclusion and the note 28 invalid repeat/skip states. Offline synthetic
ODK Validate checks are not Collect/Enketo execution or acceptance evidence.
Dynamic-count reduction, richer XPath/options, JavaScript-to-XPath equivalence and
automatic per-artifact JavaRosa validation remain required before corresponding
runtime/publish claims. No CI or harness change is included; notes 29/31/35 remain
separate reviewed tooling/workflow work.

Those model-era next-unit statements are now historical. ADR 0061 supplies the
bounded edited Kusanya workbook import and atomic Salesforce round-trip path;
structural or arbitrary third-party XLSForm conversion remains separate. C10.10
was independently reproduced from the exact PR #121 head. Do not mark Phase 1
complete from that acceptance result or from model and unit tests alone.

ADR 0044 adds the administrator browser composition: a trusted injected
login verifier issues the exact host-only cookie, a live same-origin bootstrap
returns CSRF, and database-first logout clears both server row and browser cookie.
Both browser adapters now refuse hosts with automatic request logging, closing note 94.
External identity selection, mounting/secret wiring and the actor-to-Salesforce
`005` audit were subsequently supplied by ADRs 0045, 0050 and 0059. The Salesforce
authorization start and callback now share the mounted production composition;
privileged disconnect/rebind remains under note 34.

The runtime-regression unit (ADR 0015) adds optional Enketo 9.0.1/JavaRosa 6.0.0
engine probes. Bill's later Collect v2026.3.4 emulator run confirmed nested count
contexts and the count-reduction divergence, answering note 36 for Collect and
confirming note 37. It also found that qualified metadata can lose `instanceID`
after a nested count change. The finding 60 correction emits conventional
unprefixed metadata, retains the guarded UUID calculation and changes the warning
to `DYNAMIC_REPEAT_CLIENT_SPECIFIC`. The first authorized Enketo run then exposed
finding 70: the separate `xmlns=""` reset made Transformer inject malformed
metadata. ADR 0028 removes only that reset, preserving the Collect correction.
ADR 0029 now selects the submitted-count rule; note 37 closes only after its exact
head is independently verified. No C10 or publish-ready claim follows.

The verified reviewer-print unit (ADR 0016) adds a
pure static HTML renderer using shared compiler preparation and supplied mapping
summaries. Author-only annotations remain distinct from collector help and XML.
Synthetic 144-node rendering is not the real C10 fixture or a phase gate.
Note 38 is answered by a verified source tripwire for optional probe isolation;
normal dependencies, CI and the harness are unchanged. Bill authorized the isolated
Enketo installation and the first run produced finding 70. ADR 0028 subsequently
closed that finding and answered note 36. ADR 0029 handles note 37's cross-client
count-reduction policy.

The verified authoring-interchange unit (ADR 0017) adds canonical JSON snapshots
and an XLSForm-style table projection with full
source/projection consistency checks. It preserves supported definitions and
mapping configurations, not all C4 records. The current strict binary adapter
(ADR 0018) wraps that profile in deterministic XLSX bytes with literal text cells,
bounded ZIP/XML input and fail-closed unsupported-feature checks, answering note 40.
ADR 0061 later adds bounded visible-cell import for Kusanya-exported workbooks,
atomic integration-only Salesforce persistence and a two-boundary XML comparison
harness. It does not accept arbitrary third-party XLSForms. The verifier reproduced
the exact-head comparison in a fresh org, satisfying C10.10 without broadening the
accepted workbook profile.
The original interchange unit created no org and changed no workflow, harness,
namespace or dependency.
Note 39's reviewer authorization, no-store/header protections and collector-denial
test are recorded in ADR 0016 and remain due at the first delivery unit.

The current target-schema validator (ADR 0019) is a pure bridge toward publication.
It recomputes object, field, access, record-type, lookup, external-ID and stamp
checks from a caller-supplied normalized snapshot and does not trust saved Match
Status. A future Salesforce adapter must obtain fresh Describe data as the tenant
integration user before note 34 can close. ADR 0020 adds pure
source/transform/target datatype checks and active-value checks for base restricted
picklists. Length, precision, record-type-specific picklists, executable transforms,
JavaRosa validation, immutable storage and CLI/API publication remain open. This
unit claims no C10 acceptance test or Phase 1 gate.

The current bounded publication unit (ADR 0021) normalizes uncached integration-user
REST Describe responses with exactly one injected request per distinct target
object and bounded, non-disclosing failures. It does not own OAuth, tenant tokens,
API-version selection, mapping-derived target acquisition, immutable artifacts or
CLI publication. Note 34 remains open until the concrete authenticated adapter and
refusing publisher are reviewed together.

The current preflight unit (ADR 0022) validates form and mapping inputs before I/O,
compiles deterministic XML, derives and deduplicates every mapping target, loads a
fresh ADR 0021 snapshot and runs ADR 0019/0020 validation against detached inputs.
It returns a frozen in-memory candidate and exact request count, not an immutable
stored publication or publish success. The concrete authenticated transport,
JavaRosa validation, transform execution, lifecycle/persistence and CLI/API command
remain future work. Note 34 therefore advances but stays open, and no C10 test is
claimed.

The verified package unit (ADR 0023) combines canonical authoring JSON, deterministic
XLSX, exact XForm XML, the normalized target snapshot, warnings and component hashes
under one bounded canonical JSON digest. Package target names use canonical Describe
response spelling, answering note 51 at this boundary. The immutable string is not
durable storage or publish success. Transactional persistence, lifecycle/audit,
automatic JavaRosa validation and CLI/API publication remain future work; the
deadline-enforcing authenticated transport required by notes 34 and 52 is also not
added. No C10 test or Phase 1 gate is claimed.

The current automatic-validation unit (ADR 0024) makes package success conditional
on the exact package XForm passing the reviewed ODK Validate 1.20.0 JAR. The concrete
adapter requires explicit tool paths, verifies and snapshots the pinned JAR bytes,
runs without a shell under heap/time/output/environment bounds, discards output and
fails closed if cleanup does not complete. It commits or downloads no JAR and is not
Collect/Enketo runtime evidence. Persistence, lifecycle/audit, authenticated bounded
Describe transport and CLI/API publication remain future work. Notes 34/36/37/39
remain open, note 53 remains informational, and no C10 or Phase 1 gate is claimed.

The current Describe-transport unit (ADR 0025) turns the injected ADR 0021 callback
into a concrete API 64.0 HTTPS request boundary with strict origin/path construction,
fresh caller-supplied tokens, no redirect/retry/cache behavior, bounded streamed JSON
and per-request plus publication-attempt deadlines. It implements note 52's network
deadline requirement without selecting or storing tenant OAuth credentials. Note 34
remains open until a tenant-bound authenticated connection, definition reader and
refusing publisher are composed and reviewed. No Salesforce metadata, dependency,
workflow, harness, Enketo or Android boundary changes in this unit.

The current definition-snapshot unit (ADR 0026) implements ADR 0011's narrow
definition-only View All policy for Integration and Supervisor and adds an internal
`with sharing`, user-mode reader for one bounded Form Version graph. Salesforce
IDs are resolved internally and replaced with deterministic snapshot identities
before the existing compiler/mapping shapes are returned. It adds no external
endpoint, OAuth selection, credential storage, lifecycle mutation or publication
write. Note 24 closes only after real-org effective-access verification; note 34
advances through definition loading but remains open for the authenticated refusing
publisher and its remaining connection requirements. No C10 test is claimed.

The current publication-lifecycle unit (ADR 0027) adds an internal user-mode,
savepoint-backed commit for a validated package digest and two already-uploaded
caller-owned Files. It atomically links artifacts, records audit metadata, advances
one current Published version, supersedes the prior one and freezes the complete
published definition graph. Exact retries are no-DML and mismatches refuse. It adds
no external endpoint, OAuth selection, artifact upload/delivery, target write or
CLI, so notes 34 and 39 remain open and no C10 test is claimed.

The verified instance-namespace correction (ADR 0028, issue #46) removes the
`xmlns=""` reset from the generated `<data>` root while retaining conventional
unprefixed metadata and the guarded UUID calculation. The same candidate shape has
Enketo, JavaRosa, ODK Validate and real Collect evidence. Finding 70 is closed and
note 36 is answered. Publication, delivery and storage boundaries remain outside
that unit.

The current repeat-cardinality unit (ADR 0029) makes the submitted dynamic count
authoritative per parent context. A pure bounded normalizer excludes trailing
instances from later Answers and mapping without mutating the raw submission,
refuses deficits and malformed or ambiguous counts, and preserves unknown parsed
nodes. Publication package schema 2 pins `submitted-count-v1` in its content
address. This can answer note 37 at the policy boundary after independent review,
but XML parsing, durable ingestion, Salesforce target writes and C10.2/.3 remain
future work.

The current CI-policy unit (ADR 0030) moves superseded-run cancellation into a
default-branch-owned workflow that never executes PR code. It preserves global
non-cancelling Apex concurrency and cancels at most one older same-PR run only
after repeated API proof that the protected job is still waiting with zero steps
and no runner. It does not cancel active work, approve or retry a run, alter the
harness pin, or consume a scratch org. Because `pull_request_target` uses the
default-branch copy, the first live cancellation is necessarily deferred until a
later PR synchronize event after this unit merges.

The current artifact-retention unit (ADR 0031) keeps Salesforce Files links by
ContentDocument while pinning the exact immutable ContentVersion IDs selected by
the publication commit. Newer document versions cannot move the pin. Salesforce
refuses direct version deletion, while reachable guards prevent deletion of its
document or required link. This owns note 69 and resolves its drift/deletion
risks, but neither ADR 0027 nor this
unit hashed the uploaded bytes: the future authenticated publisher must verify the
exact stored versions before commit. Notes 34 and 39 remain open. No endpoint,
delivery route, CLI, target write, C10 test or Phase 1 gate is claimed.

The current publication-API unit (ADR 0032) exposes the existing atomic lifecycle
through one strict, bounded, integration-only Apex REST POST. It adds no upload,
download, OAuth storage, tenant routing, CLI or delivery behavior. In particular,
it does not read `VersionData` and cannot attest that uploaded bytes match the
canonical package, so note 69 remains partly open for the composed authenticated
publisher. Note 34 advances through a callable refusing commit edge but remains
open for its connection, target-FLS and composition requirements. No C10 test or
Phase 1 completion is claimed.

The current CI-operations unit (ADR 0033) replaces the unprovisioned second-Dev-Hub
plan with a dedicated least-privilege CI user and independent authorization inside
the existing Kusanya Dev Hub. It closes note 77's identity, token-rotation and
logout coupling only after live migration proof; CI and the verifier still share
the Developer Edition scratch-org allocation. It adds a non-secret org registry
and changes no workflow, harness, pin or product code. Notes 34, 39 and 69 remain
open, note 75 remains informational, and no C10 or Phase 1 completion claim is
made.

The current definition-API unit (ADR 0034) exposes the reviewed ADR 0026 snapshot
reader through one strict, bounded, integration-only Apex REST POST. It returns
only the portable definition and mapping bundle, keeps user-mode sharing and FLS
effective, and grants class access only to Integration. It adds no OAuth storage,
tenant routing, target Describe, compilation, artifact upload or attestation,
commit composition, delivery route or CLI. Note 34 advances through the external
definition-read edge; notes 39 and 69 remain open, and no C10 or Phase 1 completion
claim is made.

The current artifact-attestation unit (ADR 0035) consumes a verified ADR 0023
package, uploads its XForm and XLSForm as one all-or-none Salesforce Files request,
reads back both exact immutable versions and returns their IDs only after byte-for-
byte equality. It owns note 69's remaining initial-byte obligation at the durable-
storage boundary. It does not select or persist tenant OAuth, load a definition,
run Describe/preflight, invoke the commit API, deliver artifacts or expose a CLI.
Note 34 remains open for authenticated publisher composition and restricted-user
target FLS; note 39 remains open, and no C10 or Phase 1 completion claim is made.

The current publisher-composition unit (ADR 0036) orders the strict definition
read, fresh integration-principal Describe, package and ODK validation, exact-byte
artifact attestation and immutable publication commit under one attempt-scoped
Salesforce connection and shared deadline. It makes note 69's attestation evidence
mandatory immediately before commit and carries note 83's same-principal Files
constraint into the executable boundary. Scoped View All Records permits a
cross-owner definition read but not the final Form Version update: success requires
the Integration principal to own that definition or receive record-level write
access, and this unit adds no sharing. It deliberately does not select tenants,
store or rotate credentials, expose the publish CLI, reconcile uncertain uploads,
deliver artifacts or ingest submissions. Note 34 advances through composition and
restricted-principal target-FLS verification but remains open for the tenant
connection, CLI and scoped publisher write-access decision; note 39 remains open,
and no C10 or Phase 1 completion claim is made.

The current scoped publisher-access unit (ADR 0037) adds one Admin-selected
Publisher lookup per private Form and maintains one custom-reason Edit share to
that user. The controlled-by-parent Form Version inherits the access required by
the existing user-mode commit, while every permission set retains
`modifyAllRecords=false`. Replacement, clearing and owner transfer reconcile only
the package-owned share; no user, permission assignment, group, queue, endpoint,
credential, workflow or harness change is included. This closes note 85's
shared-for-write route only after independent live verification. Note 34 remains
open for tenant connection selection, encrypted credential persistence and
rotation, and the publish CLI; note 39 remains open, and no C10 or Phase 1
completion claim is made.

The tenant-connection vault unit (ADR 0038) decides the future Salesforce
administrator connection grant as authorization code with PKCE and persists one
normalized org binding per tenant. Refresh tokens are AES-256-GCM encrypted under a
deployment-secret keyring, authenticated to tenant and org, replaceable for
Salesforce token rotation and rewrappable for service-key rotation. PostgreSQL
migrations are transactional, checksum-pinned and explicit. ADR 0039 adds an
internal trusted-tenant session and bounded refresh exchange, including PostgreSQL
serialization across replicas and conditional persistence of Salesforce-rotated
tokens. Its deadline is enforced independently of fetch abort compliance so a stalled
exchange cannot retain one tenant's row lock indefinitely. No OAuth callback,
client-app metadata, trusted HTTP authentication, final
publisher binding or publish CLI is added. Note 34 advances but remains open for
those boundaries and CLI composition; note 39 remains open, and no C10 or Phase 1
completion claim is made.

The administrator-authorization unit (ADR 0040) adds an internal authorization-code
start and one-time callback with S256 PKCE. PostgreSQL holds only a state digest and
the trusted tenant/org binding; the verifier is derived under a deployment secret.
The callback atomically consumes unexpired state before its bounded token exchange,
verifies Salesforce's signed identity and exact expected `00D` org, and persists only
the encrypted refresh token through ADR 0038. Failures require a fresh grant and
cannot leave a partial new connection. No public route is exposed because trusted
administrator HTTP authentication and tenant provisioning are not implemented.
Deployment secret wiring, disconnect/rebind, final publisher composition and the
publish CLI remain under note 34; note 39 remains open, and no C10 or Phase 1
completion claim is made.

The trusted-administrator route contract (ADR 0041) adds a Fastify adapter. An
injected verifier turns only an opaque host cookie into the immutable
actor/tenant/org context; exact-origin CSRF protects start, and a separate HMAC
cookie binds callback state to the initiating browser. Forged tenant headers cannot
select a connection. The signed provider response now authenticates before org
comparison, validates its grant metadata, returns the checked Salesforce user for
future audit, and deletes matching expired state.

The administrator-session unit (ADR 0042) adds the internal issuer behind that
contract. Fresh random sessions replace the actor's prior digest atomically, resolve
immutable provisioned tenant/org context from PostgreSQL on every request, and are
immediately revocable. The OAuth callback is bound to the exact still-live initiating
session, closing note 95. ADR 0043 makes org, authorization origin and namespace a
single immutable tenant tuple shared by approved actors, aligns namespace validation
at provisioning and routing, and serializes conflicting provisioning without residue,
closing notes 96 and 97. ADR 0044 adds secure cookie/login/logout composition and
closes note 94 by rejecting hosts with automatic request logging. Privileged
disconnect and rebind, self-service provisioning and the publish CLI remain. ADR
0045 commits the encrypted connection and an
append-only trusted-actor/Salesforce-`005` audit in one transaction, preserves prior
reauthorizations, and rolls back both writes for an unbound actor. It also centralizes
the authenticated-context decoder, closing note 98, while documenting note 99's
provider constraint. Note 34 therefore remains open for its other strands, as does
note 39; no C10 or Phase 1 completion claim is made.

ADR 0046 supplies the final internal publisher composition. It accepts only a live
trusted administrator context, compares its immutable org/origin/namespace tuple
with the selected encrypted tenant connection before credential or Salesforce use,
creates one attempt-scoped session, and passes that session as ADR 0036's sole token
source. Refresh time consumes the shared attempt deadline. A post-attestation commit
failure now returns an explicit partial-publication diagnostic because unlinked
private Files may remain and no cross-REST rollback is claimed. Salesforce access,
sharing and metadata are unchanged. Note 34 remains open for operator provisioning,
deployment wiring, external identity, privileged connection lifecycle and the
publish CLI; note 39 remains open, and no C10 or Phase 1 completion claim is made.

ADR 0047 adds the administrator publish route and PostgreSQL attempt
ledger. A live session and same-origin CSRF token are the only operator authority;
request data cannot select a tenant. Every attempt is written before OAuth and
transitions once to succeeded, failed or partial. Partial rows retain the exact
digest and ContentVersion IDs; an interrupted outcome remains started for
reconciliation rather than becoming a false success. The Salesforce request count
excludes the OAuth exchange by definition. Note 34 still covers deployment and
external-identity composition, lifecycle reconciliation and the publish CLI; no
C10 or Phase 1 completion claim is made.

ADR 0048 gives those durable attempts a read-only reconciler. Started rows resolve
as indeterminate without Salesforce access; partial rows use only their exact stored
identities to prove committed, unlinked or missing artifacts. Resolution is one-way
and race-idempotent, and cannot upload, commit, delete or retry publication. Artifact
retention/deletion and operator presentation remain future units. Note 103 corrects
the scratch-capacity documentation without changing the trusted harness in this PR.

ADR 0049 adds the corresponding read-only operator presentation boundary. A live
administrator session plus exact origin and CSRF may read only the newest 100
tenant-scoped attempt summaries. Fixed wording keeps unresolved and indeterminate
outcomes as human-judgement states rather than failures or pending work. The adapter
cannot reconcile, retry, publish, retain or delete. ADR 0050 selects provider-neutral
OIDC with Microsoft Entra ID first, derives the stable actor only from a verified
Kusanya-API access token's exact issuer and subject, and mounts session, publication
and presentation in `app.ts`/`main.ts`. Retention, operator UI, self-service
provisioning, connection lifecycle and the CLI remain later units.

ADR 0052 adds the first self-contained operator interface, administrator lifecycle
controls and bounded keyset pagination. Authority still comes only from a live
session, exact origin and its derived CSRF value. A cursor can continue the
least-data view but cannot select another tenant. Initial bootstrap,
retention/deletion, scheduled reconciliation, privileged retry, disconnect/rebind
and the publish CLI remain under note 34. Note 39 remains open, and no C10 or Phase 1
completion claim is made.

ADR 0053 adds the tenant administrator lifecycle ends. A bounded server-only command
bootstraps exactly one first OIDC-derived administrator and atomically audits it;
there is no bootstrap HTTP route and replay is refused. A live administrator can
deprovision a peer through the same origin/session/CSRF boundary. The binding remains
as an inactive tombstone, all target sessions are revoked, the change is audited, and
ordered locking prevents self, last-administrator and concurrent tenant lockout.
ADR 0054 adds the closed administrator/publisher/reviewer role model. Every request
uses the live database role: administrators manage peers and Salesforce authorization,
publishers can publish, and reviewers are limited to publication history. Enrolment
and role changes are audited atomically, while ordered locking prevents self-change
or concurrent demotion of the final full administrator. Invitations,
retention/deletion of publication attempts, scheduled reconciliation, privileged
retry, disconnect/rebind, the publish CLI and ODK Validate runtime assets remain
under note 34. ADR 0055 replaces immediate peer enrolment with opaque invitations.
Issuance reveals no global membership result; the invited OIDC identity atomically
consumes the stored role into its binding, audit and first session. Expiry, revocation,
wrong identity, replay and cross-tenant conflicts fail closed. Invitation delivery,
retention/deletion, scheduled reconciliation, privileged retry, disconnect/rebind,
the publish CLI and ODK Validate runtime assets remain under note 34. Note 39 remains
open, and no C10 or Phase 1 completion claim is made.

ADR 0056 closes note 34's publication-attempt retention/deletion strand. A live
full administrator can request one selector-free batch; PostgreSQL applies the
tenant's 90-day policy to at most 100 old safely terminal attempts and atomically
keeps one surviving audit per deletion. Started, unresolved, indeterminate,
unlinked and young rows remain protected. Scheduled reconciliation and retention,
unlinked Salesforce File cleanup, privileged retry, disconnect/rebind, the publish
CLI and ODK Validate runtime assets remain future units. Note 39 remains open, and
no C10 or Phase 1 completion claim is made.

ADR 0057 advances note 34's publish-CLI strand without adding another credential
path. One bounded stdin document drives the existing mounted login, CSRF, durable
publication and logout sequence; the live service session alone selects the tenant,
role, connection and namespace. Known refusals remain distinct from partial,
unresolved and transport-uncertain outcomes, and none permits an automatic retry.
C10 test 11 remains unclaimed until the seven supplied forms publish through a real
CI identity; C10.12 is the separate stock-Collect validation-equivalence test. Scheduled reconciliation and retention, unlinked Salesforce File
cleanup, privileged retry, disconnect/rebind and ODK Validate runtime assets remain
future work. Note 39 remains open, and no Phase 1 completion claim is made.

ADR 0058 answers publish-CLI notes 123 to 125: the executable fails closed even when
a pending transport owns no live Node handle, exit 2 distinguishes pre-result
failure from a structured exit-1 outcome, and the server and client share one
hardened cookie contract without coupling to attribute order. Protected integration
now drives the shipped binary through real TLS, the mounted service and PostgreSQL.
This is infrastructure evidence, not C10.11 or C10.12; the seven supplied forms and
real CI workload identity remain outstanding for C10.11. Note 39 and the remaining note 34 strands
remain open.

ADR 0060 admits an authored JavaScript validation only as opaque, unexecuted source.
The compiler emits explicit warnings and enforces collector behavior solely through
the accompanying XPath constraint or regex. A synthetic time-as-text fixture uses
one HH:MM pattern in its JavaScript source and portable regex, is byte-pinned, and
passes ODK Validate. C10.12 still requires the exact reviewed bytes to refuse and
accept the recorded boundary values in stock ODK Collect v2026.3.5. The seven-form
CLI workload is C10.11 in Phase 5, not part of this Phase 1 claim.

ADR 0061 adds the bounded edited-Kusanya-workbook import and atomic Salesforce
round trip. Independent exact-head evidence reproduced C10.10 after normalising
only the generated Salesforce Form key; this does not accept arbitrary third-party
XLSForms. ADR 0062 closes note 39 with mounted tenant-bound reviewer print delivery.
A live administrator, publisher or reviewer role plus exact origin and CSRF selects
one encrypted Salesforce connection; one bounded read-only snapshot is returned
under no-store, a real CSP response header and nosniff. Collector-style bearer and
public requests are refused before review, and the route can reach neither
publication nor reconciliation. C10.11, the remaining note 34 strands and the
Phase 1 gate remain separate work.

ADR 0063 answers note 135 by separating Salesforce definition review from import
and publication. A review-only service identity pairs Supervisor's definition-read
grants with the capability-only Reviewer Integration set and holds neither publish
nor import permission; full Integration retains all three for the existing
publication workflow. This creates no collector Salesforce users or licences.
Notes 136 and 137 remain informational, and no C10 or phase-gate claim is made.

ADR 0064 closes the ODK Validate runtime-assets strand of note 34 by shipping the
exact checksum-bound 1.20.0 release and headless OpenJDK 17 in the service image.
Image build and service startup each run a positive synthetic validation, while the
existing per-publication digest/private-copy/process bounds remain authoritative.
The same hardening unit answers notes 138 and 139 with a minimum-access review
profile and an exact permission-set element whitelist; note 140 remains an honest
genuine-HTTP evidence gap. No C10 or Phase 1 gate claim is made.

ADR 0065 closes note 34's scheduled reconciliation and retention strand. Every
service replica owns a bounded timer, while one PostgreSQL advisory lock serializes
the deployment. Stale started attempts become indeterminate locally; stale partial
attempts use only the bounded read-only Salesforce inspector; and one database-owned
retention batch records an explicit scheduled audit source. Unresolved, indeterminate,
unlinked and young evidence remains protected. Note 147's two source assertions pin
the exact buffer and timeout literals; note 149 adds biting unit tripwires for the
four maintenance guards previously protected only by PostgreSQL or process behavior.
ADR 0006's note 148 amendment adds bounded, non-disclosing harness categories for
unexpected verification and cleanup exceptions without granting retry authority.
Privileged retry, unlinked Salesforce File
cleanup and privileged disconnect/rebind remain separate note 34 strands. No C10 or
Phase 1 gate claim is made.

ADR 0066 implements the privileged publication-retry strand as a separate
administrator-only command. It creates one immutable child attempt from only
terminal failed/no-reconciliation or partial/artifacts-missing evidence, preserves
the source, and reuses the ordinary attempt-scoped publisher. Uncertain, committed,
unlinked, succeeded and already-used sources remain ineligible; scheduled work never
publishes. After independent verification, note 34 retains unlinked Salesforce File
cleanup and privileged disconnect/rebind. No C10 or Phase 1 gate claim is made.

ADR 0067 implements note 34's unlinked Salesforce File cleanup strand. A live
administrator selects only an opaque source attempt; PostgreSQL derives exact
tenant-owned `partial/unlinked` evidence and records a durable cleanup action. One
namespaced Apex boundary locks and rechecks the Draft Form Version and deletes both
exact, caller-owned ContentDocuments under one savepoint only when each has exactly
its platform-required inferred owner link and no business, record or library link. An
uncertain response is inspected read-only and remains indeterminate unless absence
is proved. The source evidence is retained. Note 150 is pinned by asserting that a
source with a retry child is never projected retryable. After independent
verification, privileged disconnect/rebind is the remaining note 34 strand. No C10
or Phase 1 gate claim is made.

ADR 0068 implements note 34's final privileged disconnect/rebind strand. A live full
administrator can remove only the current tenant-derived credential after PostgreSQL
proves no active, uncertain or uncleared publication evidence remains. Rebind is a
separate audited action available only while disconnected; it changes the expected
org/origin/namespace tuple but creates no credential, so the ordinary one-time OAuth
flow must authorize the new org. Tenant-row locks serialize publication and cleanup
admission with disconnect, and cleanup also requires connected state. Authorization and
publication histories survive. After independent verification this closes note 34;
notes 136, 137, 140, 150, 152 and 153 remain as separately recorded depth or evidence
items. No C10 or Phase 1 gate claim is made.
