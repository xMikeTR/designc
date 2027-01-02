# Code map legend names call-style drift

Date: 2027-01-02

Found while checking Slice 3b (interaction drift) in the running app: an arrow whose designed sync/async differs from the code is drawn amber, but the legend said amber meant only "not in the design", which read as if the arrow were missing from the design.

- The Containers legend now reads "not in the design or call style differs" when the Drift section lists a call-style mismatch; otherwise it is unchanged.
- New e2e journey in `e2e/code-map.spec.js`: an async-designed arrow over sync HTTP code shows the Drift row with file:line, the amber arrow's label and the legend wording.

Known, left as is: long arrow labels are cut, so the label shows "(designed asyn…" on the sample; the Drift row carries the full detail.
