# News and briefing delivery

This guide describes the optional delivery pipeline when configured. The local
dashboard can display saved attribution without starting any of these jobs.
For setup and recovery, see [operations](../ops/README.md). The
[September 2026 release notes](RELEASE_20260914.md) describe the earlier
deployment checks.

## News notes

The optional narrative job selects a pair when both `|residual_z| >= 2` and
`|residual| >= 50 bp`, with at most three pairs selected on a date. Google News
RSS supplies dated reporting. Gemini receives that reporting, daily model facts,
recent context and any previous note for the pair, then writes an English and
Chinese commentary.

Six checks cover sources, dates, numeric strings, causal claims, directional
forecasts and matching citations across languages. Drafts that fail are retained
for review. Mechanical checks have limits, so the source links remain available
alongside each published note. A residual belongs to a currency and date.
The model does not estimate how much an individual headline contributed.

Existing notes keep the facts saved when they were generated. A later history
recalculation can change dashboard values without rewriting those dated notes.

Daily headlines are fetched independently of the narrative trigger. The public
site includes the headlines collected at build time.

The News page leads with the saved briefing, its audio player and an email
subscription button. Four headlines are shown initially and more reporting, older
editions and sources are available on demand. Coverage of a flagged currency day
shares one explanation instead of repeating it under each story. Run timestamps,
recording details and screening notes stay in expandable sections.

The News page also pairs each currency's two largest factor contributions with
factor-related searches and a separate currency-context search. Title and snippet
rules separate retained links, candidates needing review, and exclusions. The
review list stays readable but is left out of new generated briefing notes.
Explicit quote pages, reference pages and unrelated uses of the name Vix are
excluded with reasons. Fund stories mentioning government bonds or currency
policy remain eligible for topic screening.

Matching links and normalised headlines are merged. Shortlists rotate publishers,
choosing newer reports first within each publisher. This can surface an older
report ahead of another outlet's latest item. Other retained links stay expandable.
Coverage counts use RSS publisher labels and do not establish independent
confirmation. Rewritten copies and semantic errors can survive these rules.
Publication dates have day precision and retrieval timestamps record when the app
actually observed the reporting. The `driver-sources-1` policy applies to newly
collected driver packets. Existing briefing inputs and citation ids stay unchanged.

Saved news snapshots can also be exported to a local review sheet. It hides the
screening decisions while a reviewer labels topic relevance, duplicate reporting
and whether the title/snippet supports a specific event summary. Labels start
empty. A separate offline command reports counts and rates against those labels,
with explicit denominators and no rate when nothing has been assessed. Reviewer
identity and human involvement are self-reported. These checks evaluate the saved
candidate set. They do not measure causal explanations or web-wide news recall.
The sheet works without a server, retains the site's fonts and exports progress
as a local JSON download. See [the review commands](../ops/README.md#local-news-review).

## Daily briefing and delivery

![Saved market and news inputs produce a dated briefing. Audio is attached to that edition, the public text and recordings are checked, and confirmed subscribers receive a text summary and audio link.](../src/fxdash/web/static/figures/delivery-en.svg)

Before preparing a new edition, the scheduled entries check that all six pairs
have suitable saved attribution dates. Missing inputs can request the existing
live task, with a bounded retry budget. Generation waits for those inputs.
An existing packet or readable edition is reused before any new model call.

At 08:50 New York time, the morning job saves the previous session's attribution
and the news it actually retrieved. It then requests short bilingual notes for
up to three of the largest currency moves. The notes cite reporting. A separate,
code-written checklist asks readers to verify event dates, seek independent
observations and check counterevidence. Numbers and factor definitions are
printed by code, including each basket's excluded pair.

At 09:00, the job freezes an edition from that saved packet and publishes the
site. A missing or late packet produces a dated availability notice. If text
generation fails, the saved numeric summary can still be published. Publication
retries reuse the frozen edition without fetching replacement morning evidence.
The job follows New York daylight saving time and requires the host to be running
with its user signed in. GitHub Pages may take a few minutes to deploy the push.

Outside the morning window, the scheduled entry saves a local clock observation
without fetching, generating or publishing. Missing the optional morning window
is not an execution failure. A normal exit outside the window does not establish
delivery. Clock observations stay separate from the frozen editions and acceptance evidence.

If the computer becomes available later, a separate catch-up task can generate a
dated briefing after 09:05 New York time. It checks two minutes after login and
every fifteen minutes while the host is available, without waking the computer.
It waits for current saved attribution and usable news access. New evidence is
timestamped when retrieved and the resulting text is labelled **Catch-up briefing**.
It qualifies as delivery evidence under actual-use acceptance and leaves the
original morning archive unchanged. It is not described as a 09:00 edition.
One daily generation claim limits repeated model calls. Failed pushes retry the
frozen text. When a readable morning edition already exists, only its missing
push is retried. Register this optional task with
`powershell -File ops/register_catchup_task.ps1`.

New input packets also capture the official BLS and BEA release calendars. The
briefing can carry a short list of scheduled US releases, with New York times.
Failed sources stay labelled. An empty snapshot does not
mean that no releases are scheduled. The feed contains no consensus forecasts or
actual released figures. Older editions retain their original calendar context.

Source ids, exact short excerpts, observation times, bilingual citations, numeric
claims and wording are checked before a note is used. These checks cannot verify
every paraphrase or establish causality. The model sees RSS titles and snippets,
so an event's relevance remains a research question. Raw drafts, failed checks,
model usage and input hashes stay in a separate briefing archive. Existing
residual notes and attribution history are left unchanged.

Run `python -m fxdash.narrative.morning --mode preview` for an explicitly labelled
validation preview. Register the clock gate with
`powershell -File ops/register_briefing_task.ps1`. The operations manual explains
the schedule and failure handling. Preview runs are never historical editions.
Since September 10, acceptance examines actual saved deliveries without a fixed
hour or a five-day streak. Days without invocation evidence are unobserved, not
failed. Complete inputs, real timestamps, input archives and matching push hashes
are still required. Automation provenance and news coverage are reported separately.
The earlier on-time reports remain archived as optional timetable diagnostics.
Free-form outlooks are withheld because validation samples inferred policy
effects unsupported by the retrieved titles.

### Audio briefings

The News page plays saved English and Chinese MP3s on request. Each recording has
a transcript, edition date and measured duration. Code assembles the spoken
script from frozen figures and checked news notes, without another language-model
call. The recap leads with the dollar's overall direction and up to two standout
percentage moves. It adds a brief model observation when a substantial move is
poorly explained, and one short checked news item when available. A dated upcoming
release can supply the watch point. Detailed contributions and residuals remain
under Details and sources, alongside the original saved summary.

The Azure backend uses neural speech. English uses `en-US-GuyNeural` and
Chinese uses `zh-CN-YunyangNeural`. This optional backend requires the operator's
own Speech resource, key and quota. Installed Windows voices remain a separate
local option. An Azure failure never silently substitutes a Windows recording.
See [speech setup](AZURE_SPEECH_SETUP.md).

The new recap usually takes about half a minute to a minute. Its measured-duration
gate is 15 to 120 seconds and older recording versions retain their 60 to 180 second
gate. Successful files are reused. Failed synthesis has a bounded retry budget.
Text remains readable when audio
fails. Each attachment has its own content hash and recording time. Older text
and recordings are preserved when a new audio version is added.
New recordings use a faster pace, about 1.4 times the earlier neural version.
The synthetic-voice label stays beside the player and is omitted from the spoken
introduction. Existing email links retain their original recordings.
Email summaries and new recordings omit the per-pair provisional label. Data-status
flags remain in the archived evidence and on the dashboard.

### Email subscriptions

The **Get the briefing by email** button opens a Brevo-hosted subscription form.
Readers choose the site's language and confirm through an email before joining
that language's list. Brevo stores addresses and manages confirmation and
unsubscribe links. The public repository and static site contain no subscriber
list or service credentials.

The daily email uses the same short recap as the new recording, with a link to the
audio and full website details. Both come from the frozen edition. Before
submitting a campaign, the local task verifies that the public edition, text and
both audio files match the saved version. A persistent claim limits submission
to one campaign per language and New York date. An ambiguous provider response
requires review before another send. Old missed days are not mailed as a backlog.

The target is 09:00 New York time on weekdays. The computer must be awake, signed
in and online for local delivery. A configured catch-up task can handle late
logins. Generation, deployment and email queues can delay arrival. Verify
confirmation, receipt of the daily briefing, the audio link and unsubscription
for the intended deployment.
A provider's accepted or delivered status alone does not prove inbox arrival.
See [email setup](EMAIL_SUBSCRIPTIONS_SETUP.md).

Operators can explicitly select verified text-only fallback when audio is
unavailable. A known campaign can be checked through a GET-only reconciliation
command without resending. The News delivery panel separates today's delivery
from historical English/Chinese receipts and distinguishes credential presence,
local task registration, stale runtime observations and provider-reported delivery.

### Reading older editions

The News page separates preparation, edition and delivery records. Its archive
selector shows the latest twenty saved editions without filling missing dates.
A browser-side New York clock flags older editions even when the static site has
not been rebuilt. Each build identifies the edition it contains. This avoids
mistaking a push receipt written after the build for its current delivery state.
Saved records do not prove that the scheduler is still running. An old static
page cannot observe a later failed push. Unreadable archives are labelled and
left unchanged, with earlier editions still available through the selector.

## Runtime checks

Gemini failures keep a safe category, stage, HTTP status where available, and timing.
Explicit transient HTTP failures may retry within the existing request budget.
Ambiguous transport failures, daily quota exhaustion and invalid requests do not
automatically retry. Provider error text and credentials are excluded from these
records. Frozen briefings remain unchanged after an API failure.
