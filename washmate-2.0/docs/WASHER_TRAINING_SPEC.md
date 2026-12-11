# WashMate Washer Training Specification

Status: curriculum approved; video production and authenticated completion tracking pending.

## Requirement

A washer must complete the required 30-minute laundry-care training and pass its knowledge check before the account can accept customer orders.

## Learning outcomes

By the end of training, a washer must be able to:
- Keep each customer's laundry separate and correctly identified.
- Sort garments by color, fabric, soil level, and care instructions.
- Reduce color transfer and fabric damage.
- Select appropriate washing and drying methods from care labels and customer instructions.
- Fold common garments consistently and professionally.
- Complete a final order-quality inspection.

## 30-minute video outline

| Time | Module | Demonstration |
| --- | --- | --- |
| 00:00–02:00 | Welcome and WashMate standards | Clean workspace, order separation, customer-care expectations |
| 02:00–07:00 | Sorting | Separate whites, lights, darks, bright colors, delicates, towels, bedding, and heavily soiled items; inspect pockets |
| 07:00–13:00 | Color bleeding and fabric protection | Read care labels; isolate new or dye-releasing garments; explain cold-water use where label-appropriate; avoid unsafe chemical assumptions |
| 13:00–18:00 | Washing techniques | Inspect load, pretreat only with fabric-safe methods, choose cycle/temperature, measure detergent, avoid overloading |
| 18:00–22:00 | Drying | Follow care labels, separate air-dry items, choose suitable heat, avoid over-drying, confirm garments are dry |
| 22:00–28:00 | Folding demonstrations | T-shirts, pants/jeans, towels, sweatshirts/sweaters, socks and small items |
| 28:00–30:00 | Quality check and close | Verify correct order, inspect cleanliness/dryness, follow special-care notes, fold and package neatly |

## Required teaching points

### Sorting and customer separation
- Never combine laundry belonging to different customers.
- Sort by color, fabric, soil level, and care label.
- Check pockets and inspect garments before washing.
- Separate delicates, bulky items, and heavily soiled items as appropriate.

### Color bleeding prevention
- Treat new, deeply colored, or otherwise questionable garments as potential dye-transfer risks.
- When colorfastness is uncertain, wash separately.
- Follow garment labels and customer instructions for water temperature and cycle.
- Color-catcher products are not a guarantee against dye transfer.
- Do not apply bleach, stain removers, or other chemicals unless compatible with the garment and product directions.

### Washing
- Do not overload the machine.
- Use detergent according to product directions and load size; more detergent is not necessarily better.
- Choose cycle and temperature based on garment care instructions.
- Do not promise stain removal or use aggressive treatment without an approved process.

### Drying
- Follow care labels and customer instructions.
- Air-dry or lay flat when required.
- Avoid excessive heat and over-drying.
- Confirm items are fully dry before folding and packaging.

### Folding
- Demonstrate a consistent, repeatable fold for T-shirts, pants, towels, sweaters/sweatshirts, and socks.
- Smooth garments and align edges.
- Avoid stretching necklines, cuffs, waistbands, or elastic.
- Keep personal garments organized and discreet.

## Knowledge check

Use a six-question quiz. Suggested passing threshold: 5 out of 6 correct (at least 83%).

1. What should you do when you are unsure whether a new bright garment will bleed?
   - Correct: Wash it separately.
2. Should you overload the washing machine?
   - Correct: No.
3. What determines the proper drying temperature?
   - Correct: The garment care label and customer instructions.
4. What should you do with delicate garments?
   - Correct: Follow their specific care instructions and use an appropriate cycle or hand-care method.
5. Can laundry from two different customers be mixed?
   - Correct: No.
6. What should happen before an order is marked complete?
   - Correct: Perform the final quality check.

## Production requirements

The finished video should include:
- A clear narrator and readable on-screen chapter titles.
- Real, close-up demonstrations of sorting, care-label reading, washer/dryer setup, and folding.
- Captions/subtitles and accessible audio.
- A visible chapter timeline totaling 30 minutes.
- No unsafe or universal claims about temperature, detergents, stain removers, bleach, or fabric treatment; defer to garment labels, customer instructions, and product directions.
- Original or properly licensed footage, music, graphics, and voiceover.

## Application gating requirements

The training gate is not complete until all of the following are implemented and tested:
1. An authenticated washer account is associated with training progress.
2. The video player reports verified playback progress; simply opening the page or clicking a checkbox does not count.
3. The washer cannot mark training complete before the required content has been watched.
4. The quiz is unavailable until the video requirement is met.
5. Quiz attempts and score are saved server-side.
6. A passing score records a durable training-completion timestamp and training version.
7. The order-acceptance API independently checks the completion record and rejects untrained accounts.
8. Admins can see completion status and reset/reassign training when the curriculum version changes.

## Current implementation boundary

The current WashMate preview is a frontend prototype. It does not yet have connected authentication, a database, video hosting, or a trusted order-acceptance backend. Therefore, this specification must not be represented as a live enforcement mechanism until those systems are connected and tested.
