# Design notes (from the reference video, app screens only)

Used in phase 10. Skip the reference's gaming content, avatars, game rail and badges.

**Look:** near-black canvas (#0b0b0c) with slightly lifted rounded surfaces (#151515 to #1b1b1b), faint diagonal-stripe texture on stat rows. One vivid green accent (#5ccf6a) for the active item and primary buttons, with soft green glow. Gold/amber (#e6a93a) as a secondary highlight (warnings, escalations). Muted grey (#8a8a8a) for secondary text, white for titles.

**Shapes:** pill-shaped nav, buttons and rows; 20-24px card radius; circular icon buttons.

**Layout:** left rail of round icon buttons (screens), top bar of round icon pills plus a search pill, big bold page title with a round back-arrow button, a segmented pill tab control, list rows as separate rounded pills with a thin scrollbar.

**Motion (the classy part):** slow slide/zoom pans between screens; the ring gauge draws itself with a glow; row and card hover lifts with a light sweep; badges get a diagonal shine pass on hover. Eased, ~300-600 ms, nothing bouncy. Respect `prefers-reduced-motion`.

**Glowleaf mapping:** ring gauge = invites closed vs total; podium cards = Confirmed / Declined / Escalated counts; leaderboard rows = invites (ID, creator, status, fee); Settings pill = mode switch.
