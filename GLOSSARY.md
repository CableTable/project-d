# Project D glossary

Project D's own words, based on the project docs and names in `web/`; `DECISIONS.md` wins over older descriptions, and planned features are marked below.

**Browser shard**: One contiguous run of browser-suite steps, balanced by measured time and run independently with its own server port, browser, page and screenshot subfolder. Four shards run together locally and in CI. Where: `browser.test.mjs`, `tools/browser-shards.json`.

**Pace wait**: The time until an account that is ahead of pace can resume. The usage page shows it in Work now, Limit outlook and Breaks. A **Rook wake** is a scheduled time for Rook to resume work on a named item. Both come from `usage/waits`.

## App

**PDF-compatible Illustrator file**: An `.ai` saved with Illustrator's Create PDF Compatible File option. Open imports its PDF artwork as a drawing, with one layer per outline colour; Save writes a DXF. Where: `DECISIONS.md`, Illustrator and PDF colours (TODO 300).

**Page picture**: One PDF page opened as a picture on the "PDF pages" layer, at its true page size, so it can be drawn over and saved back as a PDF page with Save as PDF (pages). A page picture on a hidden layer is not a page. Works on Drawings, Layouts and Compare. Where: `rook-hq/runs56/grill-358.md`, `grill-358c.md` (TODO 358). Avoid: background picture (that is the locked, dimmed one from Import background).

**Start screen**: The page the desktop app shows when it starts with no file, or when the last tab closes: New drawing, New layout, Open, Compare and Recent files. It covers the current tab and is not a drawing tab; the house button at the left of the tab strip shows it again. Options "At start" turns it off. Where: `rook-hq/runs49/grill-307.md` (TODO 307). Avoid: Home, Welcome screen (Home is the first ribbon tab).

**Context tab**: A ribbon tab shown for the current selection, such as Part when placed parts are selected on a layout. Where: `web/app.js`.

**Docker tab**: One of Properties, Objects, Library and Step down the right edge of the right panel, with rotated labels and the active tab blue. The title bar's >> folds the panel to that strip; a tab opens it again. X hides it; Show panel or Ctrl+1 brings it back. Width, visibility and folds are remembered on this PC. Where: `web/app.js`, `web/docker.js`; `DECISIONS.md`, TODO 282b1 and 282b2.

**Add to layout**: Takes the prepared drawing into a layout as a part at its true size. Where: `web/app.js`.

**Apply**: Commits the current preview, which in Step and repeat turns the grid into separate placed parts. Where: `web/app.js`. Avoid: Save.

**Auto-nest**: The former tool for packing mixed parts by their actual outlines. Folded into Auto plan (TODO 373 / 381). Where: `DECISIONS.md`, Auto-nest method and UI.

**Automatic dimension**: The `DIM` command: hover a line, arc or circle to see the dimension a click would make, click it, then place it; it repeats until Enter or Esc. Where: `DECISIONS.md`, TODO 155l1, 155l2. Avoid: Dimension type picker.

**Autosave**: Copies changed tabs into local recovery storage every two minutes without writing over drawing files. Where: `DECISIONS.md`, Autosave and recovery. Avoid: Save.

**Backup_of_**: The DXF beside a saved drawing that holds its disk bytes from before the latest in-place Save, replaced on every Save. Where: `web/doc.js`, `web/app.js`; `DECISIONS.md`, TODO 308. Avoid: Autosave.

**Background picture**: A dimmed, locked JPG, PNG or rendered PDF page beneath a drawing that can be scaled, rotated and measured but is left out of DXF Save and part PDF output. Where: `DECISIONS.md`, Background, Part PDF and Autosave and recovery.

**Batch export**: The Export… dialog's tab A folder at once: every .dxf and .dwg in a folder (Subfolders too optional) exported to DXF, SVG or PNG with the dialog's Format, Text, Scale, Precision, Line weights and Hidden objects; each file keeps its own units and exports its visible layers (all of them with Hidden objects ticked), to `<name>-export.<ext>` beside the file or in a chosen folder. Never overwrites (a taken name gets `(2)`, `(3)`…); a file that fails is skipped and named in the end line. Where: `web/batch-folder.js` (shared with Save as PDF's A folder at once), `web/app.js`; `DECISIONS.md`, Batch export (TODO 109d2). Avoid: Publish.

**Balloon**: A numbered inspection callout placed by hand on a drawing, PDF or picture, with its data saved in a separate balloon file. Where: `DECISIONS.md`, Inspection balloons. Avoid: Dimension.

**Base point**: The reference point from which Move measures displacement to its target. Click it with snaps or type absolute x,y in mm; a typed target pair is dx,dy from this point. Where: `DECISIONS.md`, Move tool (TODO 66a).

**Break**: Cuts the piece between two points out of one line, arc, circle or polyline, leaving two objects (a circle becomes an arc). **Break at point** splits an open object in two with no gap. Where: `DECISIONS.md`, Break and Join. Avoid: Break Apart (ungroups); Trim (cuts at crossing edges).

**Join**: Merges several selected objects whose ends touch, or collinear lines / same-circle arcs, into one object, which takes the first object's properties. Where: `DECISIONS.md`, Break and Join. Avoid: Join gaps, which only moves nearby ends together and leaves the objects separate.

**Lengthen**: Changes the length of one open line, arc or polyline at the end nearest the pick, by an amount, a percent, a total or a drag; the far end stays. Where: `DECISIONS.md`, Lengthen and Chamfer. Avoid: Extend (grows to a boundary edge); the grip option Lengthen (one grip, same result).

**Chamfer**: Joins two straight lines (or every straight corner of a polyline) with a straight bevel set back by two distances, or a length and an angle, trimming or extending the lines to it. Where: `DECISIONS.md`, Lengthen and Chamfer. Avoid: Fillet (a round corner); Join gaps' Chamfer method (bridges tiny gaps only).

**Stretch**: Moves the points inside a crossing box; objects wholly inside move. Several boxes count together; an individually picked object moves whole. STRETCH / STR uses Move's point entry in Drawings, Layouts and Compare; placed parts move by their insertion point. Where: `web/stretch.js`; `DECISIONS.md`, Stretch (TODO 97g).

**Break Apart**: Separates one selected layout group into ungrouped outlines, or an outline-only drawing block into its members one level down, keeping their placement and layers. Results stay selected; one Undo restores the object and selection. Modify menu, Ctrl+K or `BREAKAPART`. Where: `web/breakapart.js`, `web/app.js`. Avoid: Explode, which also splits polylines into lines and arcs.

**Combine (Combined object)**: Makes the selected outlines one object, as in CorelDRAW: the shapes stay exactly as they are, the object takes the last selected outline's colour, line width and layer, and closed members that overlap or nest cut holes in its fill. Break Apart gives the outlines back. Modify menu, Ctrl+L or `COMBINE` (TODO 218). Avoid: Group (members keep their own look, no holes), Weld (one merged outline, not reversible), Join (end-to-end into one polyline).

**Command alias**: A short word such as `tb` for Trace that is typed and accepted in the command bar. Where: `DECISIONS.md`, Command bar and Shortcuts. Avoid: Single-key shortcut.

**Centre on first**: Lines up the centres of the selected objects horizontally and vertically with the first selected object, which stays put. A group counts as one object. Type `center` or `centre` in Drawings, Layouts or Compare; one Undo restores the selection's positions. Relative to is ignored and stays as it was.

**Last selected**: The Relative to choice that aligns against the last selected object's bounding box, leaving that object where it is. A group counts as one object. Distribute uses the selection span.

**Align to a point**: Choose Relative to Point..., press an Align button, then click a snapped point or type X,Y. The chosen edge or centre meets that point's X or Y. Works with one object; Esc cancels and one Undo restores the move.

**Command bar**: The floating input near the cursor for commands, coordinates and clickable options, with full history available through F2. Where: `DECISIONS.md`, Command bar. Avoid: Fixed bottom command line.
**Canvas message line**: The strip below the drawing area that shows the current hint or latest command message. F2 opens the command history. Where: `DECISIONS.md`, Canvas message line (TODO 411b).
**Cursor field**: One editable or read-only box by the cursor or on the drawing beside the segment: Length and Angle take typing (Tab switches), Δx and Δy show live. Before the first point the editable fields are absolute X and Y; comma switches later chain points to coordinate entry. Rectangle and Rounded rectangle use Width and Height at the other corner, signed toward the cursor. Where: `DECISIONS.md`, Dynamic input (TODO 69), Dynamic input fields on the drawing (TODO 155t). Avoid: Command bar.
**Dynamic input**: The tag beside the cursor during point prompts showing length, angle, Δx and Δy (absolute X and Y before the first point; Width and Height at a rectangle's other corner), where typed numbers go instead of the command bar; F12 or DYN turns it on and off. Where: `DECISIONS.md`, Dynamic input (TODO 69); `TODO.md`, item 69. Avoid: Cursor tag, Live numbers.
**Dynamic prompt**: The command bar's current prompt for a number or option, shown in the Dynamic input tag. A number prompt has one entry field; an option-only prompt has text and no field. Enter there is the same as Enter in the command bar. Where: `DECISIONS.md`, Dynamic input for every tool (TODO 106). Avoid: Prompt box.

**Compare**: Overlays up to five drawing snapshots in different colours and highlights each ticked item's outline differences from the reference beyond a chosen tolerance. The Compare button calculates the differences and a table of signed area, perimeter and width × height changes; a move afterwards marks the result "out of date". Where: `TODO.md`, items 41 and 114; `web/compare.js`, `web/compare-list.js`.

**Compare reference**: The first ticked snapshot in the Compare list. All other ticked snapshots line up to it; its measurement changes are zero. Hiding a snapshot with its eye keeps it in the comparison and table; unticking leaves it out. Where: `web/compare-list.js`.

**Compare snapshot**: A copy of a drawing tab, Parts library part or disk file taken when added to Compare. A snapshot from an open drawing tab keeps its tab id: edits on the picked snapshot use that drawing's coordinates, file and Undo, and refresh its artwork and the Differences list. Closing the source tab leaves a plain copy; library and disk snapshots are read-only. The list lasts only for that Compare tab and is not saved with a drawing. Where: `web/compare-list.js`.

**Contour**: Makes one or more new outlines inside or outside a closed outline, or closed outlines around an open chain, at repeated distances, with sharp or rounded corners, on the Contour layer. **End** chooses Butt (across the endpoint), Round (a semicircle) or Square (extended by the contour distance) for open chains. Where: `DECISIONS.md`, Contour tool, Contour colour and line style, and Contour of an open line. Avoid: Trace.
**Extend tool**: Lengthens a drawing line to the nearest boundary edge ahead: pick the boundary edges (Enter alone = every line, arc, circle and polyline), then click near the end to move; the other end stays. One Undo per extend; repeats until Esc. Modify menu, Home / Modify ribbons, EX / EXTEND. Arcs and polylines follow in TODO 66i. Where: `web/extend.js`, `web/app.js`; `DECISIONS.md`, Copy, Rotate, Scale, Fillet, Extend (TODO 66b–66h).

**Array tool**: Makes a Rectangular grid or Polar ring of plain copies of selected drawing objects, in one Undo step. The 10000-object cap includes the originals and selection size. Esc adds nothing. Where: `web/array.js`, `web/app.js`; `DECISIONS.md`, Array on a drawing (TODO 75).

**Copy tool**: Copies selected drawing objects from one base point, preserving properties and originals. Single mode ends after one placement; Multiple repeats, with the mode remembered on this PC. Each placement is one Undo; Enter after a placement or Esc ends. Modify menu, Home / Modify ribbons, CO / COPY. Where: `web/move.js`, `web/app.js`; `DECISIONS.md`, Copy / Move options (TODO 155f). Avoid: In-app clipboard (Ctrl+C).

**Displacement**: The x,y vector used to Move or Copy a selection. D or Enter at the base point asks for it directly (default 0,0); Enter at the first second-point prompt uses the base point itself as the vector. Where: `DECISIONS.md`, Copy / Move options (TODO 155f).

**Fillet tool**: Rounds the corner between two drawing lines, arcs or circles, or adjacent segments of one polyline, with a tangent arc of the remembered radius (R changes it; 0 or Shift-click makes a sharp corner). Separate entities keep the sides picked; arcs and polyline segments stay finite. Circles stay whole and need a radius above 0; the tangent points nearest the picks choose the solution. Parallel lines get a semicircle whose diameter is the gap at the first line's picked end; only the second line is trimmed / extended, and the remembered radius is ignored, even with Shift. Collinear lines are refused. A trimmed polyline stays one entity with the new arc stored as a bulge. P fillets all straight corners of a LWPOLYLINE in one Undo (short corners skipped, existing fillet arcs replaced; radius 0 restores sharp corners). T remembers Trim / No trim: No trim adds an arc and keeps the picked objects, while P rebuilds the polyline. One Undo per pair or P pick; U takes back the last fillet in the command. Repeats until Enter / Esc; M says "Multiple is on". Modify menu, Home / Modify ribbons, F / FILLET. Non-adjacent segment pairs and mixed polyline / separate-entity picks are refused. Where: `web/fillet.js`, `web/app.js`; `DECISIONS.md`, Fillet options and Polyline (TODO 155h1), Fillet circles and parallel lines (TODO 155h2).
**Rotate tool**: Turns selected drawing objects about a snapped or typed pivot by a clicked or typed angle in degrees; counter-clockwise is positive. Shift uses 15° steps; C at Angle toggles a copy. A second click on a drawing selection toggles grips / corner arrows: drag an arrow to turn it, or drag ◎ to move the pivot from its default centre. One turn, one Undo; Esc cancels. Modify menu, Home / Modify ribbons, RO / ROTATE. On a layout those commands turn the selected part as before. Where: `web/rotate.js`, `web/app.js`; `DECISIONS.md`, Copy, Rotate, Scale, Fillet, Extend (TODO 66b–66h) and Same features in every tab: scope (TODO 156).

**Cutter export (Export for cutter)**: Writes a separate DXF copy containing only LINE, ARC and LWPOLYLINE, flattening curves to a chosen tolerance and leaving out text, fills and other unsupported objects. Where: `DECISIONS.md`, Cutter-safe DXF. Avoid: Normal Save.

**Export DXF**: Writes a separate DXF copy with chosen export settings (units, scale, precision, layers, text as text or curves); the open drawing and its saved state are unchanged. Where: `DECISIONS.md`, Export DXF settings; `TODO.md`, item 109. Avoid: Save, Save as.

**Hidden objects**: Objects with DXF code 60 = 1 (invisible), and the objects of off or frozen layers. The Export dialog's Hidden objects tick keeps them (DXF default on) or leaves them out (SVG / PNG default off, as Save as PDF and AutoCAD's plot do). Where: `DECISIONS.md`, Export line weights and hidden objects (TODO 109d1); `web/drawing.js`, `flatten` option `hidden`. Avoid: Invisible, Off layers.

**Export format**: DXF, SVG (and PNG, TODO 109c2) chosen in the Export dialog's Format list; Save as PDF stays its own command. Where: `DECISIONS.md`, Export format; `TODO.md`, item 109. Avoid: File type.

**Dimension**: A saved measurement callout with lines, arrows and a value that does not count toward a part's size. Where: `DECISIONS.md`, Kept dimensions and sizes and More dimension types. Avoid: Driving constraint.

**Dimension length entry**: Typing a plain number into a dimension's text to set the length of the one LINE it measures end to end; the line's second end moves and nothing else changes. Aligned dimensions set the true length; horizontal and vertical ones set only the width or height. Where: `TODO.md`, items 76a-76c. Avoid: Driving dimension, Parametric constraint.

**Dimension style**: A named preset for dimension appearance, including text height, arrow size, decimals and units. Where: `TODO.md`, item 27; `web/dims.js`.

**Dimension text override**: Text replacing a dimension's measured label; `<>` inside it shows the live measured value. Empty text or `<>` alone restores the measured label. Where: `DECISIONS.md`, Dimension text edit, both tabs.

**Division**: A side of a Jumbo sheet, or the width of a Jumbo roll, divided by a whole number, in cm. Where: `rook-hq/runs60/grill-T125.md` (TODO 364).

**Ups**: The number of parts along one side of the print sheet (the grid's columns or rows). Where: `rook-hq/runs60/grill-T125.md` (TODO 364).

**Holding**: His Excel's word for the Gripper at each end of a print sheet side. Where: `rook-hq/runs60/grill-T125.md` (TODO 364).

**Jumbo sheet**: The large stock sheet, given by its length and width in cm, that print sheets are cut from. Where: `rook-hq/runs60/grill-T125.md` (TODO 364). Avoid: Sheet (the print sheet on a Layout tab).

**Jumbo roll**: The stock roll, given by its width in cm, that print sheets are cut from. Where: `rook-hq/runs60/grill-T125.md` (TODO 364).

**Material**: A named stock the user keeps on this PC, holding its Jumbo sheet size, its Jumbo roll width, or both, picked when a layout is started. Where: `rook-hq/runs63/grill-377.md` (TODO 377).

**Auto plan**: The search over ranges of ups, gaps, grippers and extra gap for print sizes on a Jumbo sheet or Jumbo roll. Where: `web/autoplan.js`; `rook-hq/runs61/grill-364d.md` (TODO 364d), `rook-hq/runs67/grill-413.md` (TODO 413).

**Scrap %**: The percentage of the print sheet not occupied by parts, including the area taken by gaps and grippers. For a cut into strips, the areas of its print sheets and parts are summed before calculating the percentage.

**Utilisation %**: The percentage of the jumbo sheet or a metre of roll covered by parts. For This sheet, it is the percentage of the print sheet covered by parts.

**Jumbo unused**: The jumbo sheet area outside its print sheets, in cm².

**Roll unused %**: The percentage of the roll width outside its print sheets.

**Contour offset**: An Auto plan spacing choice that sets the minimum distance between outside contours, in mm. Where: `DECISIONS.md`, Auto plan contour offset spacing (TODO 409).

**Turned pair**: A plain part beside a copy turned 180° so their outlines can nest. Auto plan tries pairs along columns or rows in one-part Fill with Contour offset. Where: `DECISIONS.md`, Auto plan turned pairs (TODO 414).

**Near row**: An amber-marked Auto plan result from the separate pass with reduced gap or grippers. The **Tolerance** sets the largest permitted reduction in mm. Where: `rook-hq/runs64/grill-405.md` (TODO 405).

**Set**: In Auto plan, the ticked parts, each repeated by its **count in a set** (default 1). **Sets placed** counts whole sets. Where: `rook-hq/runs64/grill-394.md` (TODO 394).

**Strip**: With Auto plan's split on, one of the uneven or equal parts a jumbo side or the roll width is cut into, the parts adding up to it, each with its own print size. Where: `web/autoplan.js`; `rook-hq/runs61/grill-364e.md` Part A. Avoid: Job strip; Swatch strip.

**Lane**: A strip slit along a Jumbo roll, with its own print sheet repeat. Auto plan prefers cuts with lanes of equal width. Where: `rook-hq/runs63/grill-386.md` (TODO 386).

**Sparrow**: The Auto plan Worker that looks for a shorter print length for the parts in D's roll row. It can run when Print size L Max is empty or greater than that row's length. Where: `DECISIONS.md`, Auto plan Sparrow (TODO 424b).

**Strip step**: The distance in cm (5 unless changed) between the places Auto plan's split may cut a jumbo side or the roll width; the equal cut is tried too. Where: `web/autoplan.js` (`stripStep`); `rook-hq/runs61/grill-364e.md` Part A.

**Jumbo view**: The read-only picture of the current print sheet cut from the Jumbo sheet or Jumbo roll, on screen (Print layout switch) or as a PDF page. Where: `rook-hq/runs61/grill-364c.md` (TODO 364c1). Avoid: sheet view.

**Print layout**: The panel tab on a Layout tab for planning how parts are printed on sheets cut from the jumbo. Where: `rook-hq/runs60/grill-T125.md` (TODO 364). Avoid: Layout tab (the whole tab).

**Rounded up print size**: The editable L / W used by the Sizes cards. Each side starts at the print size needed rounded up to 0.5 cm. Where: `rook-hq/runs63/grill-385.md` (TODO 385).

**Drawing tab**: A tab for editing a drawing and preparing parts before putting them on a layout. Where: `DECISIONS.md`, Layout page.

**Draw Order**: The back-to-front painting order of drawing objects or placed parts. Bring to Front and Send to Back move the selection as a set. Where: `DECISIONS.md`, Canvas Clipboard, Zoom, Group and Draw Order (TODO 392a).

**Duplicate**: Makes copies of a placed part along a chosen direction, with distance measured edge to edge. Where: `DECISIONS.md`, Duplicate and Duplicate both ways.

**Edge grip**: A handle at the middle of a selected rectangle's side. Dragging it moves that side along its normal, keeping a rectangle; Shift keeps proportions about the opposite side's midpoint. Where: `DECISIONS.md`, Rectangle edge grips. Avoid: Gripper.

**Extra key**: A second or later keyboard key for a command, kept beside its main key. Where: `DECISIONS.md`, Shortcuts. Avoid: Command alias; Alt shortcut.

**Extra gap**: Adds room after one chosen row or column of the repeat grid and drops rows or columns that no longer fit. Where: `DECISIONS.md`, Extra gap.

**Extract part**: Names the selected drawing geometry and saves it in the Parts library for reuse at the drawing's prepared scale. Where: `TODO.md`, items 5, 6 and 19; `web/app.js`.

**Fit**: Changes the view so the drawing or sheet fits in the window. Where: `TODO.md`, item 42. Avoid: Scaling the drawing; Fit to sheet.

**Dotted crosshair**: Thin dotted lines that carry the crosshair's two arms out to the canvas edges, for lining things up by eye; off unless turned on, never snaps or prints. Where: `DECISIONS.md`, Dotted crosshair (TODO 133, T43). Avoid: Rubber band (a line from a picked point to the pointer); Tracking line.

**Zoom level**: The percentage at the bottom right of the canvas; 100 % shows the drawing at true size. It can be typed or picked from presets. Where: `DECISIONS.md`, Typed zoom level (TODO 137, T47). Avoid: Zoom factor; Scale (a drawing's scale is a different thing).

**Zoom Window**: Fills the view with a box dragged on the canvas. Where: `DECISIONS.md`, More zooms (TODO 74).

**Window selection**: Finishing to the right of the start selects only objects lying fully inside the area. On Drawings, Layouts and Compare with the Select tool, the lasso and click-click rectangle have a blue fill and solid blue outline. Layout parts use their rotated outline boxes. Where: `DECISIONS.md`, TODO 71 and TODO 391. Avoid: Box select, Marquee, Zoom Window (a different thing).

**Crossing selection**: Finishing to the left of the start selects objects the area touches or encloses. On Drawings, Layouts and Compare with the Select tool, the lasso and click-click rectangle have a green fill and dashed green outline. Layout parts use their rotated outline boxes. Where: `DECISIONS.md`, TODO 71 and TODO 391. Avoid: Box select, Marquee.

**Lasso**: A closed selection area traced by holding the left mouse button and dragging from empty canvas. Releasing the button closes the outline and selects objects.

**Click-click rectangle**: A selection area with two opposite corners. Click empty canvas to set the first corner, then click anywhere on the drawing to set the second. Esc cancels an open rectangle.

**Selection cycling**: Repeated Alt + click on one spot steps through the overlapping objects under the cursor, highlighting the current one. Where: `DECISIONS.md`, Window / crossing selection (TODO 71c).

**Quick Select**: A dialog (typed QSELECT or the Properties button) that selects every object of one type whose property meets a rule, such as Layer equals A or Radius greater than 15, or every object that does not. Apply to the entire drawing or current selection; Append adds to the selection. Compare uses the linked source drawing. Where: `web/qselect.js`, `web/qselectdlg.js`; `DECISIONS.md`, Quick Select (TODO 162a). Avoid: filter (the list search boxes), Select similar (matches the first selected object).

**Zoom Selection**: Fills the view with what is selected. Where: `DECISIONS.md`, More zooms (TODO 74). Avoid: Zoom to (the panel menu for one item).

**Zoom Previous**: Goes back to the view before the last pan or zoom on this tab. Where: `DECISIONS.md`, More zooms (TODO 74).

**Fit to sheet**: Works out repeat rows and columns from the usable sheet area instead of using typed counts. Where: `TODO.md`, items 7 and 8; `web/layout.js`.

**Gap**: The edge-to-edge space between neighbouring parts in a repeat grid or nest. Where: `web/layout.js`, `DECISIONS.md`, Auto-nest UI. Avoid: Gripper.

**Grid**: The live rows and columns of copies generated by Step and repeat, which become separate placed parts when applied or edited. Where: `DECISIONS.md`, Grid copies. Avoid: The drawing's snap grid.

**Grid cell**: One row-and-column position in a Step and repeat grid, holding one copy of the part. Where: `TODO.md`, item 127. Avoid: Snap grid square.

**Grip options**: The short list that opens when the pointer rests on a grip of a selected object, such as Stretch / Lengthen on a line end or Insert vertex / Remove vertex on a polyline vertex (AutoCAD's multifunctional grips); Ctrl cycles them in a hot-grip run. Where: `DECISIONS.md`, Grip options (TODO 163). Avoid: grip menu (the right-click menu in a grip run), hover menu.

**Grip mode**: What a hot grip does: Stretch (the first), Move, Rotate, Scale or Mirror, cycled with Space or Enter (AutoCAD's way); the last four act on every selected object about the hot grip, and a click or a typed angle, factor or point puts the result down and ends the grip edit. Where: `web/gripmode.js`, `DECISIONS.md`, Grip modes. Avoid: Gripper.

**Gripper**: A reserved band in mm on any sheet edge that parts must keep clear of, with zero meaning none. Where: `DECISIONS.md`, Gripper. Avoid: Grip; an extra margin added to a gripper.

**Grips**: Small handles on selected drawing geometry that move or stretch its points, centres or radius; none show when more than 200 shapes are selected (`MAX_SELECTED`), when their total handles exceed 5000 (`MAX_GRIPS`), or on the immediate Text to outlines result selection. Selecting those outlines again enables their grips within both limits. Where: `DECISIONS.md`, Grips. Avoid: Grippers.

**Group**: A set of placed parts (on a layout) or drawing objects (on a drawing) that selects, moves, turns and copies as one while keeping its members as they are. Where: `DECISIONS.md`, Group and Ungroup; Group on drawings. Avoid: DXF block.

**Guidelines**: Positioning guides dragged from rulers and used for snapping. Where: `TODO.md`, item 38; `web/guides.js`.
**Alignment guide**: A temporary thin line shown while dragging parts on a layout when the selection's box lines up with the sheet, a gripper margin or another part, with the gap in mm beside it. Where: `DECISIONS.md`, Alignment guides (TODO 67); `TODO.md`, item 67. Avoid: Guidelines (those stay until removed), Smart guide, Dynamic guide.

**Keep only this**: Deletes everything except the selected outline or geometry from the drawing. Where: `DECISIONS.md`, Outline. Avoid: Extract part.

**In-app clipboard**: The session-only snapshot of selected drawing objects or placed parts taken with Ctrl+C. On drawing and PDF sheet tabs, Ctrl+V starts follow paste; Ctrl+Shift+V pastes in place at true size. Layout paste still uses the same coordinates. Drawing objects pasted on a layout become a new Parts library part; copied placed parts keep their library links on a layout and become plain drawing objects on a drawing tab or PDF sheet, with rotation and mirrors applied. It remembers drawing source names at Ctrl+C, survives source edits and closing the source tab, and is separate from the system clipboard. Where: `web/clipboard.js`; `DECISIONS.md`, Copy and paste inside the app first, Ctrl+C on layout tabs.

**Follow paste**: Ctrl+V, Paste or `paste` on a drawing or PDF sheet tab shows a see-through clipboard preview with the scaled box's top-left at the cursor. SNAP applies; Shift / ORTHO keeps movement straight from the first cursor position. One click places and selects it in one Undo step. Esc, Undo, a tab or sheet switch, or a tool change cancels; Ctrl+V restarts. Where: `web/app.js`; `DECISIONS.md`, 211a.

**Paste in place**: Ctrl+Shift+V, Edit > Paste in place or `pasteorig` pastes the clipboard at its copied coordinates and true size, selected, in one Undo step. Where: `web/app.js`, `web/clipboard.js`; `DECISIONS.md`, 211a.

**Layout object**: A line, arc, text or other drawing object drawn straight onto a layout sheet, not part of any part, such as a setup line, note or frame. Where: `DECISIONS.md`, Tools on Layouts. Avoid: Loose part (a placed part outside the step and repeat grid).

**Block object**: A Layout object that is a block reference, with its own attributes, such as a title block on the sheet. Where: TODO 171. Avoid: Placed part (a part from the Parts library, even when it is saved as a block).

**Layout tab**: A separate tab holding a sheet, parts and their positions, grippers, gaps, marks and repeat settings, which reopen from its saved DXF. Where: `DECISIONS.md`, Layout page; `TODO.md`, item 20. Avoid: AutoCAD paper-space layout.

**Padlock**: The W / H proportions control: locked scales both sides together; unlocked changes each side independently. It starts locked and applies to selection size or the whole drawing when nothing is selected. Where: Drawing size fields; `web/app.js`. Avoid: Layer Lock.

**Linked dimension**: A dimension tied to the points it measures on a shape, so its value and position follow when that shape is reshaped, moved or scaled. Where: `DECISIONS.md`, Linked dimensions. Avoid: Dimension that drives the shape (TODO 76).

**Lock**: Prevents edits to a layer's objects on a drawing or movement of locked parts on a layout. Where: `DECISIONS.md`, Objects tab; `TODO.md`, item 37. Avoid: Hide.

**Measure**: Picks points or geometry to report a distance, size or angle without adding a saved callout unless it is kept. Where: `DECISIONS.md`, Measure and Dimensions; `web/drawing.js`. Avoid: Dimension, Measure points.

**Measure tag**: The small label beside a measured line showing its distance, ΔX, ΔY and angle, with the Keep button where keeping is allowed; it goes when the measure clears. Where: `DECISIONS.md`, Measure tag. Avoid: Cursor tag, Dynamic input.

**Measure points**: Places point objects along a curve every given length from its start, leaving the curve unchanged; AutoCAD's MEASURE command. Divide is the same with a count of equal parts. Where: `DECISIONS.md`, Divide and Measure points. Avoid: Measure (that is the distance tool).

**Micro piece**: An entity whose own path length is at most the Join gaps tolerance and whose end is within that tolerance of an entity longer than the tolerance. Join gaps removes these pieces before joining, reports the count and restores them with the joins in one Undo. A lone tiny entity stays. Where: `web/edit.js`; `DECISIONS.md`, Join gaps: micro pieces.

**Nest**: The packed arrangement of parts. The command that opens Auto plan is `autoplan` (aliases `ap`, `nest` and `n`). Where: `DECISIONS.md`, Auto plan (TODO 381).

**Centre on page**: The layout command that moves the selection as one block until its bounding-box centre meets the whole sheet's centre, ignoring grippers. Where: Arrange section, Arrange menu, typed `cp`.

**Nudge**: Moves selected placed parts, drawing objects or Compare snapshots with the arrow keys by a chosen mm step, or ten times that step with Shift. Where: `DECISIONS.md`, Nudge.

**Nudge step**: The shared positive distance in mm used by arrow keys on drawings, layouts and Compare, remembered on this PC. Set it in the Part tab / panel or with `NU` / `NUDGE` at the command bar. Where: `DECISIONS.md`, Nudge command.

**Objects tab**: The right-panel tree of layers and objects on Drawings and Compare. On a layout, its parts and placements come first under the layout, followed by its layer rows and Guides node as siblings. One search box finds layers and objects; Add layer at the foot creates the current layer with its name ready to type. Where: `DECISIONS.md`, Objects tab and TODO 282b2. Avoid: A separate drawing tab; Object Manager is the older feature name.

**Part**: A reusable piece of prepared drawing geometry at true size that can have many placements on a sheet. Where: `TODO.md`, items 4, 6 and 19; `web/layoutdoc.js`. Avoid: One placement of that part.

**Part | Layout views**: The former per-file switch between preparing a part and arranging it on a sheet, replaced by drawing tabs and separate layout tabs. Where: `DECISIONS.md`, Part / Layout and Layout page. Avoid: Describing it as the current tab structure.

**Parts library**: The local collection of named parts with previews and sizes, stored inside the app for reuse and exported to DXF only when asked. Where: `TODO.md`, item 19; `web/partstore.js`. Avoid: A folder of source files; cloud storage.

**Part tab**: The ribbon context tab that appears and selects itself when placed parts are selected on a layout. It holds their name, position, size, angle, mirror, nudge, group and lock controls. Where: `DECISIONS.md`, Ribbon; `web/app.js`.

**Placed part**: One positioned, rotated, mirrored or uniformly scaled copy of a part on a layout sheet. Its placement scale is saved in the INSERT; typing W or H in the Part tab scales both sides together. Where: `DECISIONS.md`, Placed part: X, Y, W, H, Angle and Tools on Layouts. Avoid: The library part itself.

**Preflight**: An optional drawing or layout check for duplicates, open cut paths, tiny gaps, off-sheet parts, wide lines and live text that warns without blocking export. Where: `DECISIONS.md`, Cleanup / Preflight placement and Preflight: warn, not block.

**Properties**: The panel for inspecting or changing selected objects' layer, colour, line type, outline width and supported shape values. Where: `TODO.md`, item 24; `DECISIONS.md`, Line width.

**Ribbon**: The grouped commands below the menu and document tabs. Its tabs follow the active document kind. Full shows icons and labels; Panel titles shows group names; Tab names shows only tabs. Folded commands open over the canvas. Where: `web/ribbon.js`, `web/app.js`; `DECISIONS.md`, R19 pick: Option A.
**Ribbon panel**: One titled group of commands on a ribbon tab, such as Draw or Modify on Home; each panel appears at most once per ribbon tab. Where: `web/app.js`. Avoid: Properties panel (the side panel).

**Recovery**: Offers local copies of unsaved tabs after an interrupted run, with copies removed after a successful save or clean close. Where: `DECISIONS.md`, Autosave and recovery and Recovery after a clean close. Avoid: A backup of original files.

**Recovery copy**: An autosave record of a changed tab or PDF sheet: its drawing, groups, line types, header, balloons and drawing unit. Recover brings back that sheet's balloons as sheet 1, unsaved; a background picture is not kept. Where: `web/recovery.js`, `DECISIONS.md`, Autosave and recovery. Avoid: A backup of the source picture or PDF.

**Remove duplicates**: Removes repeated or overlapping geometry on the same layer, plane and drawing space while keeping uncovered portions. Where: `DECISIONS.md`, Duplicate / overlapping geometry. Avoid: Removing overlapping parts from a nest.

**Save**: Writes DXF while protecting the opened source path, so the first save of an opened file asks for an edited copy's name. Where: `DECISIONS.md`, Save: the opened file. Avoid: Overwriting the imported original.

**Set length**: Makes a drawing or background true size by picking two points and entering their real distance in mm. Where: `DECISIONS.md`, 1:1 scale and Background.

**Shaping**: CorelDRAW-style boolean operations on the selected closed outlines (Weld = union, Intersect = the shared area, Trim = the last picked outline minus the others), giving closed polylines; outlines inside another count as its holes. Simplify keeps each outline's visible part after subtracting outlines in front. Front minus back / Back minus front keep the frontmost / backmost outline minus all others; later in the drawing means in front. Create boundary adds the union on the current layer and keeps the originals. Keep originals is one tick in Modify → Shaping, off by default and remembered on this PC: all six other operations leave their originals in place and add selected results on top; one Undo removes those results. Where: Modify menu, `WELD` / `SHAPETRIM` / `INTERSECT` / `SIMPLIFY` / `FRONTMINUS` / `BACKMINUS` / `BOUNDARY`; `web/shaping.js`. Avoid: Trim (the tool that cuts lines back to cutting edges).

**Sheet**: The physical output rectangle with a typed width and height in mm, whose bottom-left is the layout origin. In a multi-page PDF tab, a sheet is one original PDF page, with its own drawing edits and Undo; deleting another sheet keeps its original page number. Where: `DECISIONS.md`, Sheets and Open DXF; PDF sheets keep their edits (TODO 117). Avoid: Drawing extents; the whole canvas.

**Step and repeat**: Fills a layout with a regular grid of one part using rows, columns, rotation and gaps. Where: `TODO.md`, items 7 and 8; `web/layout.js`. Avoid: Auto plan for mixed parts.

**Tiny gaps**: Nearly meeting outline ends found within a chosen tolerance and joined by moving the ends together. Where: `TODO.md`, item 46; `DECISIONS.md`, Preflight: warn, not block.

**Trace**: Converts a background bitmap's coloured regions into closed vector polylines at the picture's position and size, with Outline mode built and Centreline still planned. Where: `DECISIONS.md`, Trace a bitmap. Avoid: DXF TRACE; Contour; OCR.

**Unit fix**: Multiplies or divides the whole drawing or background by 25.4 about 0,0 to correct an inch/mm size mistake without changing the unit header. Where: `DECISIONS.md`, Unit fix. Avoid: Changing display units.

**Drawing unit**: The unit a drawing shows and reads lengths in (mm, inch, ft or ft-in), chosen per drawing and saved with it; it only changes how lengths show and are typed, never the geometry. Where: `DECISIONS.md`, Drawing unit (TODO 222). Avoid: Unit fix (that rescales the geometry), display units.

**Work area**: The background used to view and edit a drawing, independently set to Follow app, Light or Dark from the status bar or View menu. Its drawing colours and feedback adapt to the background, on Drawings, Layouts (sheet paper included) and Compare alike; PDF / Print keeps its appearance. Where: `web/workarea.js`, `DECISIONS.md`, Work area (TODO 96).

## Drawing / CAD

**Advance**: The font's distance to the next glyph, including spacing adjustments. TXO keeps this distance when skipping a missing glyph. Where: `web/textoutline.js`.

**Attachment point**: The top, middle or bottom and left, centre or right point of an MTEXT box placed at its insertion point. TXO keeps this anchor after wrapping. Where: `web/textoutline.js`.

**Composite glyph**: A font glyph made from other glyphs with their own offsets or transforms, such as Å or é. TXO expands its components into ordinary closed outlines. Where: `DECISIONS.md`, Text to outlines: composite glyphs.

**Counter**: A hole inside a glyph, such as the centre of O or the ring above Å; retained as a separate closed outline with opposite winding. Where: `web/textoutline.js`.

**DXF text escape**: A sequence in TEXT such as %%d (°), %%p (±), %%c (⌀) or `\U+00E9` (é), decoded before rendering or TXO. Where: `web/drawing.js`, plainText.

**Glyph**: The shape and metrics a font supplies for a character or shaped character sequence. Where: `web/textoutline.js`.

**Missing glyph (.notdef)**: The font's index-zero replacement, often drawn as a box. TXO skips its path, keeps its advance and names the unsupported character and Unicode code point in the result. Where: `DECISIONS.md`, Text to outlines: missing glyphs.

**Text to outlines (TXO)**: Replaces selected TEXT and MTEXT with closed polylines on their own layers and colours, keeping counters, placement and MTEXT wrapping, in one undo step. Names skipped glyphs and simplified formatting. Where: Modify menu; `web/textoutline.js`.

**Text run**: Consecutive MTEXT characters sharing height, width factor, oblique angle and bold face. Brace groups restore the previous formatting; TXO measures runs together when wrapping words. Where: `web/textoutline.js`.

**1:1**: A drawing or output size in which one mm of geometry represents one physical mm. Where: `DECISIONS.md`, 1:1 scale and Output. Avoid: Fit to window.

**3D viewer**: The mode that shows a 3D model file (mesh or STEP / IGES / BREP) for looking, measuring and sectioning; it never edits the model. Where: `web/viewers.js`, `web/geom.js`. Avoid: 3D editor; model view.

**3DFACE**: A DXF face whose edges can be shown by the 2D reader but which is left out of cutter export. Where: `web/drawing.js`, `web/dxf-cutter.js`.

**ACAD_TABLE**: A DXF table that the reader draws through its referenced block. Where: `web/drawing.js`.

**ARC**: A DXF circular arc with a centre, radius and start and end angles. Where: `web/drawing.js`, `web/dxf-write.js`.

**ATTDEF / ATTRIB**: DXF records for a block's attribute definition and an inserted attribute value, such as a title-block field. Where: `web/drawing.js`, `web/dxf-write.js`.

**Block**: A named set of DXF entities reused through INSERT references, including the blocks Project D uses for parts and its own dimensions. Where: `DECISIONS.md`, Apply and More dimension types. Avoid: Layout group.

**Bounding box**: The smallest rectangle aligned with X and Y that contains an object's current shape or placement. Where: `DECISIONS.md`, Placed part: X, Y, W, H, Angle; `web/geom.js`. Avoid: Actual part outline.

**Bulge**: The number stored at a polyline vertex that makes its next segment a circular arc instead of a straight line. Where: `web/drawing.js`.

**ByLayer**: Uses the containing layer's setting for an object's colour, line type or lineweight instead of an explicit object value. Where: `DECISIONS.md`, Line width and Contour colour and line style; `web/drawing.js`.

**CIRCLE**: A DXF circle that cutter export represents as two arcs. Where: `web/drawing.js`, `DECISIONS.md`, Cutter-safe DXF.

**Cut layer**: Any layer whose name contains `cut`, ignoring case, used by Preflight to check path closure across connected ends. Where: `DECISIONS.md`, Cut layer by name. Avoid: A special DXF layer flag.

**DIMENSION**: A native DXF measurement entity drawn from its block. Project D edits its own dimensions as INSERT blocks; drawing saves export overridden ones as DIMENSION entities with the override in group 1. Where: `web/drawing.js`, `DECISIONS.md`, More dimension types and Dimension text edit, both tabs.

**DWG**: The planned AutoCAD drawing input format to be converted through LibreDWG and saved here as DXF. Where: `Project-D-scope.md`, section 4; `TODO.md`, Next sessions. Avoid: An already built reader.

**DXF**: The app's drawing and layout file format, currently written as R2000 ASCII with layout settings kept inside the file. Where: `DECISIONS.md`, File format and Save; `TODO.md`, item 20. Avoid: A private Project D file format.

**ELLIPSE**: A DXF ellipse or elliptical arc that cutter export approximates with a polyline. Where: `web/drawing.js`, `web/dxf-cutter.js`.

**Entity**: One top-level DXF object in the shown drawing space, with an INSERT counted once even if it draws many block members. Where: `DECISIONS.md`, Kept dimensions and sizes and Layer and entity counts. Avoid: One rendered line segment.

**Explode**: Replaces selected polylines with separate LINEs / ARCs or selected INSERTs with their transformed members, one block level at a time. The pieces are selected; one Undo restores the originals. Where: Modify menu, `X` / `EXPLODE`; `web/explode.js`. Avoid: Ungroup (layout parts).

**BURST**: Explodes a block one level while keeping its attribute values as visible text, including invisible attributes. Nested blocks stay blocks; one Undo restores the original.

**ATTDISP**: Sets block attribute visibility: Normal follows each attribute's invisible flag, ON shows all attributes, and OFF hides all attributes. Loose attribute definitions always stay visible.

**Attribute editor**: Edits an inserted block's attribute values. Shows the block name and each editable attribute's tag, prompt and value. Apply saves while staying open; OK saves and closes; Cancel keeps earlier Apply changes.

**Edit Attribute Definition**: Edits a loose attribute definition's tag, prompt and default value. The tag is required, has no spaces and uses uppercase letters. OK saves; Cancel leaves the definition unchanged.

**Hairline**: The project's 0.05 mm outline-width preset and minimum physical stroke for PDF / Print. Where: `DECISIONS.md`, Line width and Preflight Hairline. Avoid: Zero width; a fixed screen-pixel width.

**HATCH**: A DXF filled boundary using either solid colour or a line pattern, left out of cutter export. Where: `web/drawing.js`, `DECISIONS.md`, Cutter-safe DXF.

**IMAGE**: A DXF image reference that still counts as an entity even when the app draws nothing for it; one that carries pixels (`r.px`, a PNG data URL; a picture cut from a vector PDF on the layer `PDF pictures`) is drawn under every line and text and picked by its frame. DXF Save / Export writes the pixels as `<dxf name>-img<k>.png` beside the DXF, with IMAGE / IMAGEDEF references in the text. Desktop Open draws readable sibling PNGs; a browser picker leaves the references undrawn. Where: `DECISIONS.md`, Layer and entity counts; "PDF pictures (TODO 305a)"; "PDF pictures in DXF (TODO 305b)". Avoid: The app's imported background picture.

**INSERT**: A DXF placement of a named block with position, scale and rotation. Where: `web/drawing.js`, `web/dxf-write.js`. Avoid: A copy of every member as separate top-level entities.

**Layer**: A named collection of drawing entities with shared appearance and visibility settings, with drawing locks applied per layer. Where: `DECISIONS.md`, Layers and Objects tab. Avoid: One physical film colour in every file.

**Line spacing factor**: Multiplies MTEXT's default baseline pitch of 5/3 of its text height. TXO retains the saved factor. Where: `web/drawing.js`, `web/textoutline.js`.

**LEADER**: A DXF arrowed annotation read from other drawings, while leaders made here use editable blocks on Dimensions. Where: `DECISIONS.md`, Leaders. Avoid: An inspection balloon.

**LINE**: A DXF straight segment between two endpoints. Where: `web/drawing.js`, `web/dxf-write.js`.

**Line type**: The solid, dashed or dotted pattern of a stroke. Where: `DECISIONS.md`, Contour colour and line style. Avoid: Outline width.

**Line width**: The physical outline thickness, edited in mm and saved through DXF lineweights or polyline widths. Where: `DECISIONS.md`, Line width. Avoid: A line's length.

**Line ends and corners**: An object's stroke ends (Butt / Round / Square) and corners (Miter / Round / Bevel), including dash ends. Default Butt / Miter, miter limit 10; the entity's Scale with object flag defaults off. Saved in PROJECTD DXF xdata. Properties UI and scaling behavior follow in TODO 293b. Where: `DECISIONS.md`, Line ends and corners; `web/drawing.js`, `web/dxf-write.js`.

**LWPOLYLINE**: A lightweight DXF polyline holding connected straight or bulged arc segments, including rectangles drawn here. Where: `DECISIONS.md`, Drawing tools: how they work; `web/drawing.js`.

**Model space / Paper space**: The DXF drawing and sheet spaces, with Project D showing model space unless only paper space is available. Where: `DECISIONS.md`, Drawing render. Avoid: Project D's drawing-tab and layout-tab distinction.

**MTEXT**: A DXF multiline text entity with paragraphs, a wrapping box, attachment point and inline formatting. TXO turns its laid-out text runs into closed polylines in one undo step. Where: `web/drawing.js`, `web/dxf-write.js`, `web/textoutline.js`.

**MULTILEADER / MLEADER**: Imported DXF annotation names handled by the reader's multileader renderer. Where: `web/drawing.js`.

**No plot**: A layer flag preserved in DXF as group 290 set to zero so other CAD or cutter software knows not to output that layer. Where: `DECISIONS.md`, Layer "No plot". Avoid: Hide.

**Offset**: Copies a supported line, arc, circle or polyline a chosen distance to a picked side. Where: `DECISIONS.md`, Offset, Trim, Mirror. Avoid: Multi-step Contour.

**ORTHO**: Keeps point picks or supported moves horizontal or vertical like holding Shift. Where: `DECISIONS.md`, Status bar and Move and copy by dragging.

**OTRACK**: Object-snap tracking that lines a pick up with points already acquired from drawing geometry. Where: `TODO.md`, item 21; `web/track.js`.

**Outline**: A connected chain of drawing edges, often used as a part's outer cut shape. A click on an unselected object picks it; clicking a selected object keeps the whole selection and toggles corner rotate arrows. To pick one, click empty space first or Shift+click the others away. Right-click → Select connected picks its chain. Where: `DECISIONS.md`, Click selects one object (TODO 155c) and Click on an object already in the selection (156a vs 155c). Avoid: Necessarily a single polyline.

**POINT**: A DXF point location that is left out of cutter export. Where: `web/drawing.js`, `web/dxf-cutter.js`.

**POLAR**: Angle tracking that offers dotted guides at set angle steps while picking points. Where: `TODO.md`, item 21; `web/track.js`.

**POLYLINE**: The older DXF polyline form with separate VERTEX records, distinct from LWPOLYLINE and sometimes carrying mesh data. Where: `web/drawing.js`, `web/dxf-write.js`.

**Snap**: Places a picked point on supported drawing features such as endpoints, midpoints, centres or the nearest point on a line. Where: `DECISIONS.md`, Snap. Avoid: Grid fit.
**Snap override**: A snap type for the next point only. None takes the next point without snapping. Pick an override with Shift+right-click or from Snap overrides in the command menu. Where: `DECISIONS.md`, TODO 390 and 392c.
**Snap preview**: The chip beside SNAP that shows the nearest ticked snap marker and its type name while hovering in Select mode, with SNAP on and no drag. Off by default and remembered on this PC; clicks and selection stay unchanged. Where: `DECISIONS.md`, TODO 212.
**Nearest snap**: The lowest-priority snap: the closest point on a line, arc, circle, ellipse, polyline or spline under the pointer, drawn as an hourglass; ends, middles and centres win when they are in reach. Where: `DECISIONS.md`, Nearest snap. Avoid: On-line snap.

**Snap types**: The tick list beside SNAP, also opened by `OSNAP` / `OS`: end, middle, centre (AutoCAD Center), geometric centre, point (AutoCAD Node), quadrant, extreme, intersection, extension, insertion, perpendicular, tangent, nearest, apparent intersection and parallel. Extreme defaults off; all others default on. Ticks are remembered on this PC, outside drawing files. Where: `TODO.md`, items 68, 155k and 264; `web/snap.js`.

**Snap candidate**: One enabled snap point of the object under the pointer. During a point pick, Tab moves the marker and label through these candidates and a click accepts the displayed point. Typed cursor fields keep Tab for field switching. Where: `web/edit.js`, `web/app.js`; `DECISIONS.md`, TODO 155k as built.

**Acquired edge**: The most recently hovered straight edge during a point pick. Extension projects onto its infinite support beyond its ends; Parallel projects onto a line through the previous picked point in that edge's direction. Hidden geometry and flattened curves cannot supply the edge; finishing the action clears it. Where: `web/snap.js`, `web/app.js`.

**Tangent snap**: An exact point on a circular circle / arc / bulge whose radius is perpendicular to the line from the previous picked point. The previous point must be outside the circle and the tangent must lie on the arc's finite sweep. Where: `web/snap.js`.

**Intersection snap**: A real crossing or tangent touch of finite lines, arcs, circles or straight / bulged polyline segments, shown with an X. Candidates come from geometry within the cursor's pick tolerance; extended lines and flattened ellipse / spline curves are excluded. Where: `web/modify.js`, `web/edit.js`.

**Quadrant snap**: A circle's 0 / 90 / 180 / 270 degree points, restricted to the sweep for arcs and bulged polyline segments, shown with a diamond. Ellipses retain their axis ends as quadrant points. Where: `web/drawing.js`.
**Extreme snap**: Every point where a curve (spline, ellipse, arc, circle, bulged polyline segment) turns from going down to up, or left to right, as seen on screen: its lowest, highest, leftmost and rightmost points. Not on straight pieces. Off by default in the snap types list. Where: `TODO.md` item 264, `web/drawing.js`.

**SOLID / TRACE**: DXF filled shapes handled together by the reader and left out of cutter export. Where: `web/drawing.js`, `web/dxf-cutter.js`. Avoid: Bitmap tracing for TRACE.

**SPLINE**: A DXF curve defined by control data and approximated by a polyline for cutter export. Where: `web/drawing.js`, `web/dxf-cutter.js`.

**Fit-point spline**: A SPLINE that carries the points it passes through (fit points) as well as its control points. Extend lengthens it with a straight piece along its end direction.

**Control-vertex spline**: A SPLINE that carries only control points, so the curve is pulled toward them rather than through them. Extend continues its own last curve.

**TEXT**: A DXF single-line text entity, unlike MTEXT. Where: `web/drawing.js`, `web/dxf-write.js`.

**Tolerance**: The allowed distance used by a particular operation, such as joining tiny gaps, comparing outlines or flattening cutter curves. Where: `TODO.md`, items 41 and 46; `DECISIONS.md`, Cutter-safe DXF. Avoid: One global precision setting.

**VERTEX**: A child record storing a point and related data in an older POLYLINE. Where: `web/drawing.js`, `web/dxf-write.js`.

**VIEWPORT**: A DXF paper-space view record handled by the reader but outside the normal writer's supported set. Where: `web/drawing.js`, `web/dxf-write.js`. Avoid: A Project D layout tab.

**WIPEOUT**: A DXF masking boundary that covers geometry behind it in the renderer. Where: `web/drawing.js`. Avoid: Deleting the covered geometry.

**Wireframe**: An app-wide outline-only view with one-pixel coloured lines, no fills and no background pictures. Remembered for the app; saved drawings, PDF / Print and exports keep their normal appearance. Where: `DECISIONS.md`, Wireframe; View menu and status bar.

## Screen printing

**All colours black**: Prints every artwork layer in black rather than its drawing colour for film output. Where: `DECISIONS.md`, PDF colour pages.

**Check print**: A scaled paper proof; its optional title block includes a warning that it is not film. Where: `DECISIONS.md`, PDF page rules. Avoid: A 1:1 film master.

**Colour page**: One PDF page for each visible artwork layer when printing one page per colour, with Sheet and Marks excluded as artwork on layouts. Where: `DECISIONS.md`, PDF colour pages. Avoid: Automatic separation by every entity's colour.

**Crop marks**: Output marks showing where the sheet artwork should be trimmed. Where: `DECISIONS.md`, Sheets and PDF. Avoid: Registration marks.

**Film**: The true-size artwork output used to prepare a screen, normally one film per print colour. Where: `DECISIONS.md`, Output and PDF colour pages. Avoid: A fitted check print.

**Job strip**: The job information strip added through the PDF dialog's Marks options. Where: `DECISIONS.md`, PDF export dialog.

**Margins**: The unprinted page edges in PDF / Print, typed in mm for Top, Right, Bottom and Left. Standard keeps 8 mm on tiles and 10 mm on check prints; Office printer sets 5 mm. Disabled on a 1:1 sheet / cut page. Where: `web/export.js`; `DECISIONS.md`, PDF margins correction (TODO 217).

**Same on all sides**: The PDF / Print margins toggle that makes typing any one side set all four sides. Where: `web/export.js`; `DECISIONS.md`, PDF margins correction (TODO 217).

**Mirror**: Flips the film page, including strip text, so it reads from the emulsion side, while tile labels remain unmirrored. Where: `DECISIONS.md`, PDF Mirror. Avoid: Mirror X or Y of one placed part.

**Negative**: Produces a black page with white artwork and marks. Where: `DECISIONS.md`, PDF colour pages.

**Registration marks**: Common marks repeated on the colour pages so the printed colours can be aligned. Where: `DECISIONS.md`, PDF colour pages and Marks default. Avoid: Crop marks.

**Selection only**: The PDF / Print tick that exports only selected drawing objects, with hidden objects still excluded. Off on each open, disabled without a selection. On a layout tab it exports the selected placed parts, cut to their box (default) or on the sheet page. On Compare it exports the selected visible drawing, cut to its box with no selection page radios. The page keeps the drawing's existing cut and title block rules. Where: `web/export.js`; `DECISIONS.md`, PDF (TODO 214a–c).

**Tile**: One overlapping A4 or A3 page of a larger 1:1 output, used to assemble the full-size drawing. Where: `DECISIONS.md`, PDF page rules. Avoid: A repeat-grid copy.

## Workflow

**As-built board**: A local `mockups/R<n>_AB_*.html` board drawn from real screenshots after every UI build and kept as the record of the screen as shipped. Where: `CLAUDE.md`, How changes ship; `WORKFLOW.md`, As built. Avoid: A proposed mock-up.

**Brief**: The task file given to a worker with the branch, spec, allowed files, checks and expected reply. Where: `WORKFLOW.md`, Every brief says.

**Grill**: Rook's question rounds before medium or large work to settle choices and terms, recording terms here and decisions in DECISIONS.md. Where: `WORKFLOW.md`, Grill before building. Avoid: Code review.

**One PR per session**: All session changes use one branch and one pull request, with commits per change and a single merge after approval and green checks for the head commit. Where: `CLAUDE.md`, How changes ship.

**Bishop**: The family name for workers on Rakshith's second Claude account, launched through `claude2`. Where: `WORKFLOW.md`, Who does what. Avoid: Rook's main account. Old name: Pip (until 2026-10-21).

**Bishop daily cap**: The cumulative weekly allowance of 14% times IST calendar day k, from the reset date as day 1 (Monday's 15:30 IST reset), carrying unused allowance forward and requiring approval to exceed it. Where: `WORKFLOW.md`, Bishop's daily budget. Avoid: 14% of the five-hour window.

**Bishop-build**: The second-account builder for mock-ups, screenshots and overflow builds, with a fresh session for each build or fix round. Where: `CLAUDE.md`, House rules; `WORKFLOW.md`, Who does what.

**Bishop-look**: The Haiku worker that looks at screenshots and reports the visual findings in a few lines for Rook. Where: `CLAUDE.md`, House rules; `WORKFLOW.md`, Keeping Rook small.

**Bishop-review**: The read-only build review role, with separate fresh reviews for spec fidelity and code standards in their own throwaway worktrees. Where: `WORKFLOW.md`, Two reviews per build. Avoid: Knight review.

**Bishop-test**: The worker that downloads the released exe and drives it on the PC, including its native dialogs, using an isolated test profile. Where: `WORKFLOW.md`, PC test. Avoid: Browser-only checks of `web/`.

**R-boards**: The numbered local design rounds such as R11 or R14 used for proposed screens and their As-built records in the Project D Mockups canvas. Where: `WORKFLOW.md`, Mock-up and As built. Avoid: Files to commit.

**Retro**: A session-end review of commits, briefs and worker reports that suggests rule or process changes for Rakshith to choose before merge. Where: `WORKFLOW.md`, Retro at session end. Avoid: A code-fix round.

**Handover retro**: The one short retro over only the outgoing Rook's transcript, launched at each Rook handover; the next Rook applies what it recommends first. Where: `WORKFLOW.md` rule 4. Avoid: The session-end retros.

**Rook**: The main-account Opus lead who plans, writes briefs, chooses UI, reads short reports and handles pushes and merges. Where: `CLAUDE.md`, House rules; `WORKFLOW.md`, Who does what.

**Knight**: The Codex worker for feature and fix builds and web research, which tests and commits builds without pushing and has no review role. Where: `CLAUDE.md`, House rules; `WORKFLOW.md`, Who does what. Avoid: Bishop-build; reviewer. Old name: Rowan (until 2026-10-21).

**Pawn**: The Antigravity worker for quick web lookups in its own research folder. Where: `WORKFLOW.md`, Who does what. Avoid: Builder; reviewer. Old name: Scout (until 2026-10-21).

**Session**: A bounded round of Rook-led project work collected in one PR, while each worker build, fix or review uses its own fresh execution session. Where: `CLAUDE.md`, One PR per session; `WORKFLOW.md`, Session end. Avoid: One TODO item per PR.

**Usage gate**: The check of cached Rook, Bishop and Knight usage before launching a worker to choose available headroom, wait for reset or pause. Where: `WORKFLOW.md`, Usage gate; `DECISIONS.md`, Cached usage CLI. Avoid: A per-run money cap.

## Open questions

- Should the Agents decisions and workflow summaries be reconciled? `DECISIONS.md` assigns builds to Sonnet and permits small lead edits, while `CLAUDE.md` and the current `WORKFLOW.md` role table make Knight the default builder and `CLAUDE.md` says Rook writes no code; the workflow's opening and fresh-lead prompt still assign builds to Bishop, so the role definitions above leave the disputed default and lead-edit policy unsettled and the recorded decisions take precedence.
- Should `WORKFLOW.md` and `CLAUDE.md` state both review models consistently? The newer two-review instructions assign Opus medium to spec review and Sonnet high to standards review, while the general role descriptions call Bishop-review Opus medium throughout.

**Castle mode**: The fallback when Rook runs short of usage: Bishop-lead leads and reviews, Knight builds, only S items are taken. Where: `WORKFLOW.md`, Castle mode.

**Ticket tag**: A comma-separated label in support/tickets.md, uploaded as a Tags array and used by the Tickets tab's filter chips (for example bug, feature or mod). Where: usage page, Tickets. Avoid: A separate Bugs / Features tab.

**TODO sub-step**: An indented numbered line such as `66a.` under its parent item in `TODO.md`; a leading ✅ after its number marks it done. The usage page folds these lines under “N of M done” and remembers opened lists. Avoid: Inferring sub-steps from progress prose such as “(a built, b next)”.

**Tokens used, running total**: The usage page's cumulative lines across 14 IST days for Rook, Bishop and Knight. Each day adds input + output + cache-creation tokens, excluding cache reads; Codex cached input is subtracted from input. Where: usage page, Usage. Avoid: Lifetime totals, usage-limit percentages or the per-session runs table.

**Limit outlook** shows the most urgent 5 h or weekly hit estimate in IST for each account. All limits folds out the full readings and Done today on the Usage tab.

**Breaks day view** shows one IST calendar day on the Usage tab's Breaks chart. Open it from a weekday button or column and return with Week. Where: `DECISIONS.md`, TODO 397c.

**Title block**: The optional 22 mm box at the bottom of a fitted/check PDF print. Its file name, scale, part / size / page, date and footnote can be edited in PDF / Print; Reset restores automatic text. Turning it off gives its space to the drawing. Settings belong to the file. Avoid: Job strip (the separate label on a 1:1 sheet or tile).

**Print data**: The 22 mm box of job facts at the bottom right of a layout's check print and Jumbo view PDF pages: typed (customer, project, volume, machine, thickness) and read from the layout (jumbo, part, print sheet, ups, grippers, gaps), each with its own tick. Saved in the layout file. Where: `rook-hq/runs61/grill-364c.md` (TODO 364c2). Avoid: title box, Title block (the separate box beside it).

**Title block (sheet)**: The block object a Layouts sheet carries (Home > Parts > Title block): one per sheet, bottom-right inside the grippers, with attributes for title, drawing no., revision, scale, sheet size, date, drawn by, material and file name. Scale, size, date and file name are automatic until typed; double-click edits them in the Attribute editor, where Reset puts one back to automatic. Typed values belong to the file, with the PDF Title block settings; the switch there hides it. Where: TODO 9a, `web/titleblock.js`. Avoid: Title block (the PDF strip), Block object (any block on a layout).

**Swatch**: One square colour box. Left click sets the selected objects' fill colour, right click their line colour (CorelDRAW; TODO 295).

**Colour picker**: The shared dialog opened from Properties, ribbon, Layers and Contour colour boxes. Edits a draft through HSB, RGB, simple-formula CMYK or hex; OK applies it and Cancel discards it. Add to Swatches remembers a colour on this PC.

**HSB**: Hue (0–360 degrees), saturation and brightness (0–100 percent), used by the Colour picker's hue strip and gradient square.

**True colour**: An exact RGB colour stored in DXF group 420, accompanied by the nearest indexed colour (ACI, group 62) for older readers.

**Swatch strip**: The column of swatches at the right edge of the window: default colours on top, then the saved swatches (Add to Swatches), then the last 12 colours used at the bottom.

**Fill**: A solid colour inside a closed outline, part of that outline.

**Fill tool**: The tool that puts a fill inside a closed outline.

**Eyedropper**: The tool that picks the line colour and fill from one object and applies them to the others you click.

**Freehand path**: A fence drawn by dragging with the mouse in Quick Trim or Extend; when you let go, everything it crosses is trimmed (Extend: extended).

**Colour readout**: The tool that shows the R G B, C M Y K and hex of the object, picture pixel or panel under the cursor inside the app; a click copies the hex.

**Full paint**: One pass that clears the drawing canvas and draws every item again. Counted in `data-paints` on the drawing canvas; a frame that reuses the Kept picture is not one. Where: `web/app.js` `paintOverlay`; `DECISIONS.md`, Layout kept picture (P7b2).

**Kept picture**: The bitmap of the last Full paint of a heavy tab, saved before the overlay (marks, ghosts, a dragged part) is drawn. Wheel and pan frames move and scale it; on a layout a hover, click or part drag frame whose base is unchanged (same view, size, theme, parts, layers) draws it 1:1 and then only the overlay. Where: `web/app.js` `snap`, `web/perf.js` `sameBase`; `DECISIONS.md` Big-file performance (TODO 55) and Layout kept picture (P7b2).

**Shape tool**: The tool (`shape`, in Modify beside Join) that edits the selected objects' Nodes, as CorelDRAW's Shape tool: click or box-select nodes, drag them (all by one offset), double-click an outline to add one, Delete removes them, and the right-click offers Break at node and Join nodes. Works on Drawings, Layout objects and Compare. Where: `web/shape.js`, `web/app.js` `shapeMenu`; `DECISIONS.md` Shape tool (TODO 139).

**Node**: A point of an object the Shape tool edits: a polyline's vertex, a line's or an arc's end, a circle's quadrant (not a segment middle or a centre). An end node is the first or last vertex of an open object (Join nodes takes two of them). A Bezier node (see **Handle**) has a type: **Cusp** (the two handles are free), **Smooth** (collinear, lengths free) or **Symmetrical** (collinear, equal length); a handle drag keeps it (Smooth turns the other handle, Symmetrical mirrors it). Where: `web/shape.js` `nodesOf`, `nodeType`, `setNodeType`.

**Reduce nodes** (`reducenodes`) removes eligible nodes from the selected outlines within a tolerance in drawing units. The Shape tool previews the result and applies it in one Undo step. Open ends, polyline arc endpoints and Bezier cusps are kept. Where: `web/shape.js` `reduceNodes`.

**Close outline** joins the two end nodes of one selected open polyline or Bezier SPLINE.

**Select all nodes** selects every node of the objects selected in the Shape tool.

**To curve** converts an outline into a Bezier SPLINE. On a polyline, it targets the segments after the selected nodes or the whole outline when no node is selected. Straight segments stay straight until a handle is dragged. Where: `web/shape.js` `toCurve`.

**Pen tool**: The tool (`pen`, in Draw beside Polyline; no short word, `p` stays Polyline) that draws a SPLINE node by node: a click is a corner node (its segments straight), a click-drag a Symmetrical node (the pointer is its handle, free of snaps; Shift locks the angle). Enter, Space, a double-click or Enter in the right-click menu ends and keeps the path, Esc cancels all of it, `U` drops the last node, a click on node 1 (or `c`) closes it, a drag on node 1 shapes the closing segment first. Always a Bezier SPLINE, also when every node is a corner. Works on Drawings, Layout objects and Compare. Where: `web/draw.js` kind `pen`, `toEntity` case `spline`; `DECISIONS.md` Pen tool (TODO 140a).

**Handle**: The control point beside a Bezier node that sets the curve's direction there (two per segment, on the thirds of a straight one; the Shape tool shows a selected node's and drags it, the Pen tool makes it from a drag). Where: `web/shape.js` `handlesOf`.
