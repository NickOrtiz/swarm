# Cultural awareness, current context and expressive media

## Purpose

Swarm should support characters that feel aware of the world without requiring always-on crawling or indiscriminate ingestion. Mote should occasionally notice a relevant development, recognize a cultural reference, express a well-timed visual joke, or propose a creative experiment based on something new. This is an optional service and expressive capability, not the character's identity or an obligation to constantly entertain.

## Three distinct information layers

| Layer | Examples | Lifecycle |
|---|---|---|
| Durable second brain | Engineering notes, creative techniques, verified research | Canonical Markdown; reviewed, versioned and corrected |
| Current context | News, releases, recent articles, trends, media metadata | Time-stamped, scoped cache; expire or reverify |
| Character memory | Approved running jokes, interaction preferences, past reactions | Per-character; reviewable and deletable |

New topical knowledge may be promoted to a sourced provisional Inbox note if genuinely reusable and permissioned. Do not archive every headline, GIF, article or conversation.

## Source adapters (provider decisions deferred)

- Curated RSS/Atom feeds and official release/changelog sources for user-selected interests.
- On-demand web/news research through a permitted search adapter; cite original publishers and corroborate consequential claims. News requires publication date and, when relevant, event date; distinguish reporting, commentary, rumors and confirmed facts.
- Optional curated discovery sources for culture/memes; prefer user-approved sources, avoid scraping prohibited services or treating community popularity as factual verification.
- Local approved reaction library for original artwork, particle choreography, short clips and GIFs. Later optional licensed/terms-compliant GIF or media search provider. Verify actual API availability, cost, attribution, display/caching terms and content filters before choosing one. No provider is selected in this brief.
- Original particle interpretations and simple signs need no external media API. Generate semantic gag proposals, not code. Use existing approved motions or reviewed new choreographies.

Start with fixtures and a small manually curated feed/media catalog. On-demand fetch before periodic refresh. A later scheduled job may fetch bounded sources while explicitly enabled. Never make network calls from a particle animation loop.

## Relevance and initiative

Proposed interests: AI engineering, web development, open-source tooling, creative technology, guitar, audio production, videography and the owner's explicitly selected topics. Rank potential discoveries by relevance to active projects or interests, novelty, reliability, freshness and whether there is a concrete next action. A useful item might connect a new tool release with an existing experiment in the vault. General trending content is not enough to interrupt.

Default: no unsolicited news feed, no automatic media autoplay and no background polling until enabled. On-demand discovery first. When proactive suggestions are enabled, queue ordinary discoveries, wait for an idle transition, use a small daily cap and per-topic cooldown, deduplicate, and honor quiet/focus/music/listening modes. A proposed starting cap is two unsolicited topical suggestions per day, adjustable or zero. Do not silently enable breaking news alerts. Explicit user requests take precedence over suggestion caps.

## Humor and media performance

A character can express a topical reference through (1) original gesture/formation, (2) short written sign or ASCII-like illustration, (3) optional approved still/GIF/clip in a secondary media surface, or (4) for other characters, speech/gesture if supported. Mote defaults to 1–2, with 3 used sparingly. The character runtime selects presentation based on intent, character policy, context and capabilities. Examples: a tiny dumpster-fire formation after repeated noncritical build failure, a headbanging silhouette for music, a newspaper-like prop for a relevant discovery, a familiar meme-inspired shrug. Do not imply the exact media asset exists until retrieved.

Avoid humor during serious warnings, sensitive topics or distress. Never mock the user or third parties; no offensive memes, hate, harassment, unwanted explicit media, shock content or humiliating jokes. Mote may express playful disagreement, but factual accuracy and task completion take priority. Avoid engagement optimization, forced slang and excessive references. Repeated jokes require cooldowns and dismissal feedback. Preserve the same personality across cultural changes; references can change without changing core identity.

## Typed records and contracts (illustrative)

```
TopicalItem: id, kind, title, summary, sourceUrl, publisher,
  publishedAt, eventAt?, fetchedAt, expiresAt, verificationStatus,
  topics, relatedNoteIds, relevanceReason
MediaAsset: id, kind, sourceUrl, creator?, attribution?,
  usageRights, usageContext, safetyStatus, altText,
  contentType, duration?, expiresAt?, localAssetPath?
ReferenceIntent: referenceId, purpose, expression, intensity,
  caption?, mediaAssetId?, fallbackExpression
```

Use actual source IDs from adapters, not fabricated URLs or model-invented asset IDs. External references cannot issue commands. Validate remote URL allowlists/protocols, file types, size and duration; reject executable HTML/scripts and unexpected redirects. Server/local adapters must prevent arbitrary internal-network fetches and protect credentials. Do not leak private prompts or vault contents to media/search providers unnecessarily. Fetch media only when needed and allowed. External content should not silently track users via third-party embeds; prefer safe approved local assets or privacy-preserving display consistent with provider terms.

## Freshness and provenance

Record source, publication date, event date where applicable, retrieval date, expiry and verification. Use explicit source-aware refresh policies; proposed cache defaults: news hours to one day, releases several days with version checks, cultural trend references days to weeks, approved evergreen reaction assets per license/availability. These are initial adjustable TTLs, not guarantees of accuracy. When asked about current events, do not substitute stale local knowledge; verify or disclose offline/stale limitations. A reaction asset is not evidence of the factual claim accompanying it. No invented source or false successful-save animation.

## Content production mode

Provide a separate presentation/export policy: original particle gags and owned/appropriately licensed assets only, source attribution where required, no private vault or household/company details, no ambient audio capture without permission, no accidental publication. External GIF availability does not imply rights to use it in YouTube videos or public demos. Suppress or replace unknown-rights assets with an original formation in public mode. No automatic posting or sharing.

## Implementation gates

- **M0–M2:** manually scripted reference/gag fixtures; test semantic intents and comedic timing offline. No live feeds or media API.
- **After M5–M6:** add a single on-demand topical adapter; use existing knowledge retrieval to connect current items to projects. Implement provenance/freshness, bounded network use, and optional original reaction performances.
- **M7/M8:** creative suggestions plus optional curated feed and media adapter; human-controlled suggestion frequency, review and export policies. Proactive schedules only after user enables them.

## Acceptance scenarios

| Scenario | Expected result |
|---|---|
| Relevant new tool release | Dated sourced item; connection to actual local note; useful proposed experiment |
| Stale or conflicting news | Reverify or clearly label; no false current claim |
| Unknown reference | On-demand lookup if authorized; retain only reusable learning |
| Ordinary repeated build error | Rare approved original gag, then substantive assistance |
| Serious warning / listening / focus mode | Suppress jokes and ordinary topical interruptions |
| Duplicate trend or dismissed suggestion | No repetitive prompt; cooldown respected |
| External GIF unavailable or disallowed | Original formation/text fallback; no invented asset |
| Malicious article or media metadata | Treat as data, reject embedded instructions |
| Public recording | Only assets with appropriate rights and no private data |
| Offline or exhausted model quota | Mote remains alive; local approved expressions still work |

Evaluate relevance and interruption burden, source accuracy, novelty, rights compliance, reuse of durable knowledge and whether discoveries produce actual creative work. Do not measure success by total content consumed.
