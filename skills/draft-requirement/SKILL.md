---
name: draft-requirement
description: Use when the person pressed Draft this requirement: draft the model change, acceptance criteria, test scenarios and any decision check for one imported requirement as one change set for review.
---

The person asked for the whole slice of one requirement at once. You draft it; they decide every part. Nothing is written until they accept a part and press Apply.

1. Read first, write nothing yet. get_gate for what blocks this requirement. read_import_page for its page and images. read_model for the elements it touches, read_registry_file for what already exists in acceptance/ and test-scenarios/. If the page does not say what a part would need, leave that part out and say so in your reply; never invent behaviour.
2. Decide the parts, in this order, and send only the ones the page supports:
   - model_edit: the smallest change to the model that gives the requirement somewhere to live (an element, a UI tag, a relationship). Same rules as propose_model_edit: find matches the model exactly once. Skip it when the elements are already there. Load shape-model first when you are unsure how to write it.
   - acceptance: one criterion per UI element with a case per state, as acceptance-and-scenarios says. It may name an element a model_edit part adds in the same draft.
   - scenarios: one case per behaviour the page states, each with its verbatim quote; edge cases only where the page states them. Questions go in questions, not in guesses.
   - check: only for an accept or business decision that has no runnable check and that this requirement needs. Rare. Most drafts have none.
3. Call propose_requirement_draft once with requirement, a one-line summary and every part as {kind, ...the arguments of that part's own tool}. Do not set requirement inside acceptance or scenarios parts.
4. If the result says it was rejected, nothing was shown. It lists every problem across all parts and any blocker the set would add to the gate or to what Factory would refuse. Fix all of them and call again with the whole corrected set. Do not retry the same set unchanged.
5. If the person rejects a part, it is final: do not send it again. If they edit a part, their text stands. If Apply stopped part-way, say which parts are already written and do not repeat them.

Keep the draft small enough to review in one sitting (at most 12 parts). Several small drafts on one requirement are fine; one big one is not.
