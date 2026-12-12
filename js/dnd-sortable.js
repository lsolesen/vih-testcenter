// js/dnd-sortable.js — Genbrugelig HTML5 Drag-and-Drop sorteringshjælper (aktiveres via træk-grebet ⠿, så tekstfelter og klik aldrig forstyrres!)
export function attachDragSort({
  container,
  itemSelector,
  handleSelector = ".drag-grip",
  idAttr = "data-dndid",
  horizontal = false,
  onReorder
}) {
  if (!container) return;
  const items = Array.from(container.querySelectorAll(itemSelector));
  if (items.length < 2) return;

  let draggedEl = null;
  let draggedId = null;

  const clearDropClasses = () => {
    items.forEach((el) => {
      el.classList.remove("is-drop-before", "is-drop-after");
    });
  };

  items.forEach((item) => {
    if (horizontal) item.classList.add("dnd-item-horiz");
    item.classList.add("dnd-item");

    const handle = handleSelector ? item.querySelector(handleSelector) : item;
    if (handle && handle !== item) {
      // Only enable draggable="true" when pointer is down on the grip handle so inputs/text selection inside the card work 100% natively!
      handle.addEventListener("pointerdown", () => {
        item.setAttribute("draggable", "true");
      });
      handle.addEventListener("pointerup", () => {
        if (!draggedEl) item.removeAttribute("draggable");
      });
      // Prevent clicking the grip inside <summary> from toggling <details>
      handle.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
      });
    } else {
      item.setAttribute("draggable", "true");
    }

    item.addEventListener("dragstart", (e) => {
      draggedEl = item;
      draggedId = item.getAttribute(idAttr);
      item.classList.add("is-dragging");
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = "move";
        try { e.dataTransfer.setData("text/plain", draggedId || ""); } catch {}
      }
    });

    item.addEventListener("dragend", () => {
      item.classList.remove("is-dragging");
      if (handle && handle !== item) item.removeAttribute("draggable");
      clearDropClasses();
      draggedEl = null;
      draggedId = null;
    });

    item.addEventListener("dragover", (e) => {
      if (!draggedEl || draggedEl === item) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
      const rect = item.getBoundingClientRect();
      const before = horizontal
        ? (e.clientX - rect.left) < rect.width / 2
        : (e.clientY - rect.top) < rect.height / 2;
      clearDropClasses();
      item.classList.add(before ? "is-drop-before" : "is-drop-after");
    });

    item.addEventListener("dragleave", () => {
      item.classList.remove("is-drop-before", "is-drop-after");
    });

    item.addEventListener("drop", (e) => {
      if (!draggedEl || draggedEl === item) return;
      e.preventDefault();
      const rect = item.getBoundingClientRect();
      const insertBefore = horizontal
        ? (e.clientX - rect.left) < rect.width / 2
        : (e.clientY - rect.top) < rect.height / 2;
      clearDropClasses();

      const currentIds = items.map((el) => el.getAttribute(idAttr)).filter(Boolean);
      const fromIdx = currentIds.indexOf(draggedId);
      const targetId = item.getAttribute(idAttr);
      if (fromIdx === -1 || !targetId) return;

      const withoutDragged = currentIds.filter((id) => id !== draggedId);
      let toIdx = withoutDragged.indexOf(targetId);
      if (!insertBefore) toIdx += 1;
      withoutDragged.splice(toIdx, 0, draggedId);

      if (withoutDragged.join("|") !== currentIds.join("|") && typeof onReorder === "function") {
        onReorder(withoutDragged);
      }
    });
  });
}
