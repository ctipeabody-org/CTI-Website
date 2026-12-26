-- Explicit existing timeline selections, matched by canonical archive ID only.
-- Apply after history-public-fields.sql; no Item changes or new records.
UPDATE item_collections SET date_label=COALESCE(date_label,'June 11, 2006'), appear_on_timeline=1 WHERE collection_id='CTI-007' AND publication_status='published';
UPDATE item_collections SET date_label=COALESCE(date_label,'October 21, 1994'), appear_on_timeline=1 WHERE collection_id='CTI-009' AND publication_status='published';
UPDATE item_collections SET date_label=COALESCE(date_label,'October 3, 1972'), appear_on_timeline=1 WHERE collection_id='CTI-014' AND publication_status='published';
UPDATE item_collections SET date_label=COALESCE(date_label,'October 4, 1976'), appear_on_timeline=1 WHERE collection_id='CTI-015' AND publication_status='published';
UPDATE item_collections SET date_label=COALESCE(date_label,'March 1, 1979'), appear_on_timeline=1 WHERE collection_id='CTI-016' AND publication_status='published';
UPDATE item_collections SET date_label=COALESCE(date_label,'May 26, 1981'), appear_on_timeline=1 WHERE collection_id='CTI-017' AND publication_status='published';
UPDATE item_collections SET date_label=COALESCE(date_label,'June 29 · circa 1986 (year inferred)'), appear_on_timeline=1 WHERE collection_id='CTI-018' AND publication_status='published';
UPDATE item_collections SET date_label=COALESCE(date_label,'October 31, 1992'), appear_on_timeline=1 WHERE collection_id='CTI-020' AND publication_status='published';
UPDATE item_collections SET date_label=COALESCE(date_label,'April 14–20, 1995'), appear_on_timeline=1 WHERE collection_id='CTI-021' AND publication_status='published';
UPDATE item_collections SET date_label=COALESCE(date_label,'May 18, 1997'), appear_on_timeline=1 WHERE collection_id='CTI-022' AND publication_status='published';
UPDATE item_collections SET date_label=COALESCE(date_label,'January 19, 2001'), appear_on_timeline=1 WHERE collection_id='CTI-023' AND publication_status='published';
UPDATE item_collections SET date_label=COALESCE(date_label,'October 21, 2012'), appear_on_timeline=1 WHERE collection_id='CTI-4b19d971-ea5a-4105-ad5c-f4e04824ac28' AND publication_status='published';
UPDATE item_collections SET date_label=COALESCE(date_label,'November 1, 2018'), appear_on_timeline=1 WHERE collection_id='CTI-025' AND publication_status='published';
UPDATE item_collections SET date_label=COALESCE(date_label,'August 29, 2019'), appear_on_timeline=1 WHERE collection_id='CTI-026' AND publication_status='published';
UPDATE item_collections SET date_label=COALESCE(date_label,'June 12, 2022'), appear_on_timeline=1 WHERE collection_id='CTI-027' AND publication_status='published';
UPDATE item_collections SET date_label=COALESCE(date_label,'1924 (8 Elul 5684; death date)'), appear_on_timeline=1 WHERE collection_id='CTI-037' AND publication_status='published';
UPDATE item_collections SET date_label=COALESCE(date_label,'Fall 2019'), appear_on_timeline=1 WHERE collection_id='CTI-012' AND publication_status='published';
