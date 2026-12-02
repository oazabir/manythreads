-- channels 0025 (P42-08): the sidebar entries a person pins out of "More". Forward-only: never edit once applied.
--
-- The sidebar keeps Org chart, Jobs and Deliveries under a "More" row. A person who wants one in the main list pins it; the choice is theirs and follows them to every device, so it
-- lives with the rest of their view of the team (`sidebar_prefs`), not in the browser. Entry ids only (`org`, `jobs`, ...), at most 20.

ALTER TABLE app.sidebar_prefs ADD COLUMN pinned_nav text[] NOT NULL DEFAULT '{}' CHECK (cardinality(pinned_nav) <= 20);
