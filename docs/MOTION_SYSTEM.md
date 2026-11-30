# Motion system

FieldProof is a tool used in bad light with one hand. Motion is used only where it explains that a state changed, and every state it accompanies is also written in words. There is no intro animation, no scroll effect and no decorative motion, by decision: the brief allows three uses.

| Motion | Where | Duration | What it explains |
|---|---|---|---|
| Banner colour change | Save-state banner: blue to amber to blue (rust when something failed) | 200 ms | The phone's overall state changed. The banner's words and count change at the same moment. |
| Switch thumb | "Simulate no signal", "Simulate lost replies" | 150 ms | The switch moved. `aria-checked` and the sentence beside it carry the state. |
| Fill bar | Under a queue row while that item is being sent | 700 ms, linear, once | This item is in flight. The row's chip reads "Synchronizing". |
| Loading dots | After "Loading..." text | 1.2 s steps | Something is being fetched. The text says what. |
| Pressed offset | Buttons move 1 px on press | instant | The press registered. |

The walkthrough page uses the same banner and switch transitions and nothing else.

## Reduced motion

`@media (prefers-reduced-motion: reduce)` sets every transition and animation to none, hides the fill bar and shows the loading dots statically. Nothing depends on motion: the state word, the count and the live-region announcement carry the meaning. The accessibility test measures colours with reduced motion on, so they are checked at rest.

## Not animated, on purpose

Route changes (focus moves to the page heading instead), the sign-out dialog (native `<dialog>`), the before and after comparison (a native range input the user drags), checklist reordering (there is none), and the report's sticky action bar.

## Announcements

Each change that motion accompanies is also sent to an `aria-live="polite"` region as a sentence, for example "Photo after: corridor side: saved on this device. 3 items waiting for signal." and "Synchronized. 0 items waiting."
