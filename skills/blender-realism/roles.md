# Roles: how to spawn the subagents

The kit's `prompts/07-critique.md` and `prompts/08-fix-loop.md` hold the prompt templates. This file
says how to hand them over.

## Builder

A normal worker (strong model). Brief: the stage file path, the element folder, the project file,
`prompts/do-not.md`, the gate it must pass, the list of kit commands it may run. It writes files and
commits; it reports the gate result and the check numbers. It does not get `rubric.hidden.json`.

## Critic

A **fresh agent, not a fork**. Brief with image paths only (each labelled `Image k: id, kind,
provenance`). Send Round A alone; send Round B to the same agent only after it answers; send the
hidden rubric as a third, separate call. Tell it to crop and zoom freely, never to measure from
pixels or count tiles, to name one fault per axis below the top score, and to give each fault an id
`R<n>-NN`, an axis, the image it sees it in, a severity and what the picture should show instead.
It never sees scripts, recipe, or the build conversation. Parse its answer into `review-<n>.json`;
compute pass/fail yourself.

For a stubborn axis (failed twice): build three variants differing only in that property, label them
neutrally, run the pairwise prompt in both positions, keep the consistent winner.

## Verifier

Another fresh agent. Brief: for each fix item, the item text and a before/after image pair of the
same shot. It answers applied / not applied / regressed with one sentence of visual evidence and
lists any new fault. Unsure counts as not applied. Write `verify-<n>.json`.

## Cheap helpers

Scout (find references, read a datasheet, list candidate sources) and chore (rename files, fill
provenance rows from known facts, mechanical edits). They never score art and never set a spec value
without a source.

## Orchestrator duties

Hold the hidden rubric. Count rounds. Enforce the three-change cap by reading `progress.md`. Ask the
owner for any upload, publish or paid generation. Stop after three failed rounds and show the reviews.
