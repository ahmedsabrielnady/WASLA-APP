// Clinic, queue and directory actions. They load the first time one is tapped,
// so a customer opening the maintenance sector never downloads the clinic code.
import { CART_CATEGORIES, applyRoute, cairoDay, captureDeviceLocation, cartLines, loadClinicBoard, loadClinicQueue, loadClinicSlots, loadCustomerProviderContact, loadNursingProviders, loadOrderTracking, loadProviderGeo, openAuth, persistCart, recordProductView, refreshProvider, render, root, selfActionedRefs, showToast, startNeedVoice, state, stopNeedVoice, syncGeoForm, syncUrl, trackEvent, visitorKey } from "../main.js";

export async function run(action, event, button) {
    if (action === "clinic-spec") { state.clinicSpec = button.dataset.spec || ""; render(); return true; }
    if (action === "nursing-providers-retry") { state.nursingProviders = null; state.nursingProvidersError = ""; render(); await loadNursingProviders(); return true; }
    if (action === "need-voice-start") { await startNeedVoice(); return true; }
    if (action === "need-voice-stop") { await stopNeedVoice(); return true; }
    if (action === "ticket-type") { state.ticketType = button.dataset.value || "كشف"; render(); return true; }
    if (action === "board-refresh") { loadClinicBoard(state.clinicBoardSlug, state.clinicBoardKey, state.boardDay); return true; }
    if (action === "board-next") {
      if (state.boardBusy) return true;
      state.boardBusy = true;
      render();
      try {
        const no = await dataApi.callNextClinicTicket({ slug: state.clinicBoardSlug, key: state.clinicBoardKey, day: state.boardDay });
        showToast(no === null || no === undefined ? "مفيش حد مستني." : `اتنده رقم ${no}.`, no === null || no === undefined ? "info" : "success");
      } catch { showToast("مقدرناش ننده. جرّب تاني.", "error"); }
      state.boardBusy = false;
      loadClinicBoard(state.clinicBoardSlug, state.clinicBoardKey, state.boardDay);
      return true;
    }
    if (action === "board-done" || action === "board-cancel") {
      const ticket = button.dataset.ticket || "";
      if (!ticket) return true;
      try {
        await dataApi.setClinicTicketStatus({ slug: state.clinicBoardSlug, key: state.clinicBoardKey, ticket, status: action === "board-done" ? "done" : "cancelled" });
      } catch { showToast("مقدرناش نعدّل التذكرة. جرّب تاني.", "error"); }
      loadClinicBoard(state.clinicBoardSlug, state.clinicBoardKey, state.boardDay);
      return true;
    }
    if (action === "dir-type") { state.dirType = button.dataset.value || ""; render(); return true; }
    if (action === "dir-spec") { state.dirSpec = button.dataset.value || ""; render(); return true; }
    if (action === "dir-area") { state.dirArea = button.dataset.value || ""; render(); return true; }
    if (action === "dir-open") {
      const slug = button.dataset.slug || "";
      if (!slug) return true;
      applyRoute({ view: "clinicDir", clinicDir: slug });
      syncUrl();
      window.scrollTo({ top: 0, behavior: "auto" });
      return true;
    }
    if (action === "cal-day") {
      state.clinicDay = button.dataset.day || state.clinicDay;
      state.pickedSlot = "";
      await loadClinicSlots();
      render();
      return true;
    }
    if (action === "cal-prev" || action === "cal-next") {
      const today = cairoDay(0);
      const month = /^\d{4}-\d{2}$/.test(state.calMonth) ? state.calMonth : today.slice(0, 7);
      const [y, m] = month.split("-").map(Number);
      const next = new Date(Date.UTC(y, m - 1 + (action === "cal-next" ? 1 : -1), 1));
      const label = `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, "0")}`;
      if (label < today.slice(0, 7)) return true;
      state.calMonth = label;
      render();
      return true;
    }
    if (action === "slot-hour") {
      const hour = Number(button.dataset.hour);
      state.openHour = state.openHour === hour ? -1 : hour;
      render();
      return true;
    }
    if (action === "pat-cancel-ask") {
      state.cancelAskId = button.dataset.orderId || "";
      render();
      return true;
    }
    if (action === "pat-cancel-no") {
      state.cancelAskId = "";
      render();
      return true;
    }
    if (action === "pat-cancel-yes") {
      const orderId = button.dataset.orderId || "";
      if (!orderId) throw new Error("الموعد مش محدد.");
      await runWithBusyState(state, async () => {
        await dataApi.clinicPatientCancelAppointment(orderId, "مش هقدر أجي");
        selfActionedRefs.add(String(orderId));
        state.cancelAskId = "";
        state.orderTracking = await loadOrderTracking(orderId);
        showToast("الميعاد رجع للعيادة، وبلغناها.", "success");
      });
      render();
      return true;
    }
    if (action === "pat-arrive") {
      const orderId = button.dataset.orderId || "";
      if (!orderId) throw new Error("الزيارة مش محددة.");
      await runWithBusyState(state, async () => {
        await dataApi.clinicPatientArrive(orderId);
        state.orderTracking = await loadOrderTracking(orderId);
        showToast("سجلنا وصولك — السكرتيرة شايفاك.", "success");
      });
      render();
      return true;
    }
    if (action === "retry-doctor-page") {
      state.doctorRetried = false;
      state.doctorTries = 0;
      state.doctorTriesFor = "";
      applyRoute({ view: "doctor", doctor: state.doctorSlug });
      render();
      return true;
    }
    if (action === "q-call") {
      await runWithBusyState(state, async () => {
        const called = await dataApi.clinicStaffCallNext();
        await loadClinicQueue();
        const name = Array.isArray(called) ? called[0]?.patient_name : called?.patient_name;
        showToast(name ? `بينادي: ${name}` : "بينادي اللي عليه الدور.", "success");
      });
      render();
      return true;
    }
    if (action === "q-arrive") {
      const orderId = button.dataset.orderId || "";
      if (!orderId) throw new Error("الزيارة مش محددة.");
      await runWithBusyState(state, async () => {
        await dataApi.clinicStaffArrive(orderId);
        await loadClinicQueue();
      });
      render();
      return true;
    }
    if (action === "q-done") {
      const orderId = button.dataset.orderId || "";
      if (!orderId) throw new Error("الزيارة مش محددة.");
      await runWithBusyState(state, async () => {
        await dataApi.clinicStaffSetStatus(orderId, "done");
        await loadClinicQueue();
      });
      render();
      return true;
    }
    // Cancelling a patient's ticket is a two-tap action: the secretary sees the name and has to
    // confirm. The public board has no cancel at all; only this screen, behind a session, does.
    if (action === "q-cancel-ask") {
      state.qCancelAsk = button.dataset.orderId || "";
      render();
      return true;
    }
    if (action === "q-cancel-no") {
      state.qCancelAsk = "";
      render();
      return true;
    }
    if (action === "q-cancel-yes") {
      const orderId = button.dataset.orderId || "";
      if (!orderId) throw new Error("الزيارة مش محددة.");
      await runWithBusyState(state, async () => {
        await dataApi.clinicStaffSetStatus(orderId, "cancelled");
        state.qCancelAsk = "";
        await loadClinicQueue();
      });
      showToast("التذكرة اتلغت.", "success");
      render();
      return true;
    }
    if (action === "walkin-open") {
      state.walkinOpen = true;
      render();
      return true;
    }
    if (action === "walkin-cancel") {
      state.walkinOpen = false;
      render();
      return true;
    }
    if (action === "q-clear-priority") {
      const orderId = button.dataset.orderId || "";
      await runWithBusyState(state, async () => {
        await dataApi.clinicStaffClearPriority(orderId);
        await loadClinicQueue();
      });
      render();
      return true;
    }
    if (action === "clear-newborn") {
      const orderId = button.dataset.orderId || "";
      if (!orderId) throw new Error("الزيارة مش محددة.");
      await runWithBusyState(state, async () => {
        await dataApi.clinicSetNewborn(orderId, false);
        await refreshProvider();
        showToast("اتشالت الأولوية.", "success");
      });
      render();
      return true;
    }
    if (action === "pick-slot") {
      // No full repaint here: a repaint would wipe the consent boxes the patient just ticked.
      state.pickedSlot = button.dataset.slot || "";
      root.querySelectorAll(".slot").forEach((el) => el.classList.toggle("is-active", el.dataset.slot === state.pickedSlot));
      const slotField = root.querySelector('form[data-form="clinic-book"] input[name="slot"]');
      if (slotField) { slotField.value = state.pickedSlot; slotField.dispatchEvent(new Event("change", { bubbles: true })); }
      return true;
    }
    if (action === "clinic-choose") { state.clinicDoctorId = button.dataset.doctorId || ""; await loadClinicSlots(); render(); document.getElementById("clinic-form")?.scrollIntoView({ behavior: "smooth", block: "start" }); return true; }
    if (action === "provider-filter") { state.providerFilter = button.dataset.filter || ""; state.listLimits = { ...(state.listLimits || {}), providerOrders: ORDERS_PAGE_SIZE }; render(); return true; }
    if (typeof action === "string" && action.startsWith("ps-")) {
      try {
        if (action === "ps-open") {
          if (CONFIG.isPublicPreview) throw new Error("الطلب متوقف في نسخة المعاينة.");
          // The product page is public: a visitor who is not signed in can read it and put it in the
          // cart. Sign-in is asked for at checkout, not at the product.
          const product = (state.products || []).find((p) => String(p.id) === String(button.dataset.product));
          if (!product) throw new Error("المنتج مش متاح.");
          state.psheet = { id: product.id, category: button.dataset.category, weightG: Number(product.weight_step_g) || 250, qty: 1, opts: {}, note: "" };
          recordProductView(product.id);
          if (state.user?.id) { try { dataApi.recordView("product", product.id, visitorKey()); } catch { /* a view count is cosmetic */ } }
          render();
          return true;
        }
        const sh = state.psheet;
        if (!sh) return true;
        const product = (state.products || []).find((p) => String(p.id) === String(sh.id));
        sh.note = root.querySelector("[data-ps-note]")?.value ?? sh.note;
        if (action === "ps-close" || !product) { state.psheet = null; render(); return true; }
        if (action === "ps-opt") {
          const g = button.dataset.group, c = button.dataset.choice;
          const def = (product.options || []).find((x) => x.label === g);
          if ((def?.choices || []).some((x) => x.label === c && choiceSoldOut(x))) return true;
          if (sh.opts[g] === c) { if (!def?.required) delete sh.opts[g]; } else sh.opts[g] = c;
          const vs = selectedChoiceStock(product, sh.opts);
          if (vs !== null) sh.qty = Math.max(1, Math.min(sh.qty, vs));
        } else if (action === "ps-w") {
          const step = Number(product.weight_step_g) || 250;
          const cap = Math.min(MAX_WEIGHT_G, Math.floor(Number(product.stock) / step) * step);
          sh.weightG = Math.max(step, Math.min(cap, sh.weightG + (Number(button.dataset.delta) < 0 ? -step : step)));
        } else if (action === "ps-q") {
          const vs = selectedChoiceStock(product, sh.opts);
          sh.qty = Math.max(1, Math.min(20, Number(product.stock) || 1, vs === null ? 20 : vs, sh.qty + (Number(button.dataset.delta) < 0 ? -1 : 1)));
        } else if (action === "ps-add") {
          const miss = missingRequired(product, sh.opts);
          if (miss) throw new Error(`اختار ${miss} الأول.`);
          const category = sh.category;
          if (!CART_CATEGORIES.includes(category)) throw new Error("قسم السلة غير صالح.");
          const lines = state.carts[category] || [];
          const fresh = { id: product.id, qty: sh.qty, weightG: isWeightProduct(product) ? sh.weightG : undefined, opts: { ...sh.opts }, note: String(sh.note || "").trim().slice(0, 60) };
          const existing = lines.find((line) => lineKey(line) === lineKey(fresh));
          if (isWeightProduct(product)) {
            const w = (existing?.weightG || 0) + fresh.weightG;
            if (w > MAX_WEIGHT_G) throw new Error("الحد الأقصى 20 كجم للصنف.");
            if (w > Number(product.stock)) throw new Error("الكمية المطلوبة مش متوفرة. المتوفر " + formatWeight(product.stock) + ".");
            fresh.weightG = w; fresh.qty = 1;
          } else {
            const q = (existing?.qty || 0) + fresh.qty;
            if (q > 20) throw new Error("الحد الأقصى 20 من نفس الصنف.");
            if (q > Number(product.stock)) throw new Error("الكمية المطلوبة مش متوفرة. المتوفر " + product.stock + ".");
            const vs = selectedChoiceStock(product, sh.opts);
            if (vs !== null && q > vs) throw new Error("المقاس ده المتوفر منه " + vs + " بس.");
            fresh.qty = q;
          }
          if (!existing && lines.length >= 10) throw new Error("السلة تتسع لـ 10 أصناف.");
          state.carts[category] = existing ? lines.map((line) => (line === existing ? fresh : line)) : [...lines, fresh];
          persistCart(category);
          trackEvent("cart", product.id);
          state.psheet = null;
          const ids = cartLines(category).map((line) => line.merchant).filter((id) => id && !state.merchantNames[id]);
          if (ids.length) state.merchantNames = { ...state.merchantNames, ...(await dataApi.getMerchantNames(ids)) };
          showToast("اتضاف للسلة");
        }
        render();
      } catch (error) { showToast(error.message || "تعذر التعديل.", "error"); }
      return true;
    }
    if (action === "menu") { state.menuOpen = !state.menuOpen; render(); return true; }
    if (state.menuOpen) state.menuOpen = false;
    if (action === "auth") openAuth("login");
    else if (action === "goto-merchant-products") {
      await refreshProvider();
      setTimeout(() => document.getElementById("merchant-products")?.scrollIntoView({ block: "start" }), 250);
    }
    else if (action === "goto-intake") {
      const tab = Array.from(root.querySelectorAll(".page-tab")).find((b) => b.textContent.includes("شكاوى"));
      tab?.click();
      setTimeout(() => root.querySelector(".intake-panel")?.scrollIntoView({ block: "start" }), 150);
    }
    else if (action === "open-intake") {
      const id = button.dataset.orderId;
      try {
        const v = await dataApi.getVisitIntake(id);
        state.intakeView = { ...(state.intakeView || {}), [id]: v ? { complaint: v.complaint, patient_name: v.patient_name || "", urls: await Promise.all((v.image_paths || []).map((x) => dataApi.getIntakeImageUrl(x).catch(() => null))).then((a) => a.filter(Boolean)) } : null };
      } catch (error) { showToast(error.message || "تعذر فتح الشكوى.", "error"); }
      render();
    }
    else if (action === "get-location") {
      const currentAddress = root.querySelector('input[name="address"]')?.value ?? state.pendingAddress;
      state.pendingAddress = currentAddress;
      await captureDeviceLocation();
    }
    else if (action === "pick-on-map") {
      syncGeoForm();
      state.pendingAddress = root.querySelector('input[name="address"]')?.value ?? state.pendingAddress;
      if (!state.pendingLocation) state.pendingLocation = { lat: DEFAULT_CENTER.lat, lng: DEFAULT_CENTER.lng, accuracy: 0 };
      render();
    }
    else if (action === "geo-open") await loadProviderGeo(button.dataset.orderId);
    else if (action === "provider-contact") await loadCustomerProviderContact(button.dataset.orderId);
    else if (action === "delivery-map") {
      const id = button.dataset.requestId;
      try {
        const row = await dataApi.getDeliveryLocations(id);
        state.deliveryRoutes[id] = row && isValidPoint(row.out_pickup_lat, row.out_pickup_lng)
          ? { pickup: { lat: row.out_pickup_lat, lng: row.out_pickup_lng }, dropoff: { lat: row.out_dropoff_lat, lng: row.out_dropoff_lng } }
          : { none: true };
      } catch (error) {
        state.deliveryRoutes[id] = { error: error.message || "تعذر تحميل الخريطة." };
      }
      render();
    }
  return false;
}
