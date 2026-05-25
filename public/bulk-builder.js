/* Studmuffin Bulk Journey Builder — standalone, no framework */

(function () {
  'use strict';

  const CONCURRENCY = 4;
  const DEFAULT_ENGAGE_BASE = 'https://engage-360.shiprocket.in';
  const GO_TEMPLATE_SEARCH_URL =
    'https://sr-engage-apiv2.shiprocket.in/external/v1/marketing/template/search';
  /** Test org — pre-filled in #orgToken (index.html). */
  const DEFAULT_ORG_TOKEN = '';

  const EVENT_OPTIONS = [
    { label: 'Buy', value: 'buy' },
    { label: 'Shopify Order Status Out For Delivery', value: 'shopify_order_status_out_for_delivery' },
    { label: 'Shopify Order Status Delivered', value: 'shopify_order_status_delivered' },
  ];

  /** UI label → EventValue for $.financial_status */
  const PAYMENT_OPTIONS = [
    { label: 'Prepaid', value: 'paid' },
    { label: 'COD', value: 'pending' },
  ];

  const RULE_PREFIX_EVENT_PART = {
    buy: 'Buy',
    shopify_order_status_out_for_delivery: 'OFD',
    shopify_order_status_delivered: 'Delivered',
  };

  const RULE_PREFIX_PAYMENT_PART = {
    paid: 'Prepaid',
    pending: 'COD',
  };

  function buildRulePrefix(eventValue, payment) {
    const eventPart = RULE_PREFIX_EVENT_PART[eventValue];
    const paymentPart = RULE_PREFIX_PAYMENT_PART[payment];
    if (!eventPart || !paymentPart) return 'SM_';
    return `SM_${eventPart}_${paymentPart}`;
  }

  function syncRulePrefixFromEventPayment(sectionEl) {
    const eventValue = $('.event-select', sectionEl)?.value;
    const payment = $('.payment-select', sectionEl)?.value;
    const prefixInput = $('.rule-prefix', sectionEl);
    if (!prefixInput) return;
    prefixInput.value = buildRulePrefix(eventValue, payment);
  }

  const SECTION_PRESETS = [
    {
      id: 's1',
      title: 'Prepaid Purchase Journey',
      hideHeading: true,
      eventValue: 'buy',
      payment: 'paid',
      rulePrefix: 'SM_Buy_Prepaid',
      delayValue: 20,
      delayUnit: 'minutes',
    },
    {
      id: 's2',
      hidden: true,
      title: 'Section 2 — Buy + COD',
      hint: 'COD order placed',
      eventValue: 'buy',
      payment: 'pending',
      rulePrefix: 'SM_Buy_COD',
      delayValue: 20,
      delayUnit: 'minutes',
    },
    {
      id: 's3',
      hidden: true,
      title: 'Section 3 — Out for Delivery + COD',
      hint: 'COD out for delivery',
      eventValue: 'shopify_order_status_out_for_delivery',
      payment: 'pending',
      rulePrefix: 'SM_OFD_COD',
      delayValue: 20,
      delayUnit: 'minutes',
    },
    {
      id: 's4',
      hidden: true,
      title: 'Section 4 — Delivered + COD',
      hint: 'Delivered + claim FREE499',
      eventValue: 'shopify_order_status_delivered',
      payment: 'pending',
      rulePrefix: 'SM_Delivered_COD',
      delayValue: 20,
      delayUnit: 'minutes',
    },
  ];

  function visibleSectionPresets() {
    return SECTION_PRESETS.filter((p) => !p.hidden);
  }

  let productTitles = [];
  let runResults = [];
  let chartInstance = null;
  /** graphData from Engage flow editor (actual curl.md); IDs remapped per journey. */
  let actualCurlGraphTemplate = null;

  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  const ACTUAL_CURL_REF_IDS = {
    initial: 'fb64968f-f1a3-435b-b222-9969b1288d49',
    delay: '1a37790f-298f-4499-af06-027b10057c0e',
    action: 'f4bf4ee3-51c6-4b2a-ad19-4b42848d816e',
  };

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  const searchableSelectRegistry = new WeakMap();
  const TEMPLATE_PLACEHOLDER = 'Search or select a template…';
  let searchableSelectIdSeq = 0;

  function highlightTemplateLabel(label, query) {
    const q = (query || '').trim();
    if (!q) return escapeHtml(label);
    const lower = label.toLowerCase();
    const qi = lower.indexOf(q.toLowerCase());
    if (qi < 0) return escapeHtml(label);
    return (
      escapeHtml(label.slice(0, qi)) +
      '<mark class="ss-mark">' +
      escapeHtml(label.slice(qi, qi + q.length)) +
      '</mark>' +
      escapeHtml(label.slice(qi + q.length))
    );
  }

  function attachSearchableSelect(nativeSelect) {
    if (!nativeSelect || searchableSelectRegistry.has(nativeSelect)) {
      return searchableSelectRegistry.get(nativeSelect);
    }

    const listId = `ss-list-${++searchableSelectIdSeq}`;
    const wrap = document.createElement('div');
    wrap.className = 'searchable-select';

    const control = document.createElement('div');
    control.className = 'ss-control';

    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'ss-input';
    input.placeholder = TEMPLATE_PLACEHOLDER;
    input.autocomplete = 'off';
    input.setAttribute('role', 'combobox');
    input.setAttribute('aria-expanded', 'false');
    input.setAttribute('aria-controls', listId);
    input.setAttribute('aria-autocomplete', 'list');

    const btnClear = document.createElement('button');
    btnClear.type = 'button';
    btnClear.className = 'ss-clear';
    btnClear.setAttribute('aria-label', 'Clear template selection');
    btnClear.hidden = true;
    btnClear.innerHTML =
      '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M18 6L6 18M6 6l12 12"/></svg>';

    const btnToggle = document.createElement('button');
    btnToggle.type = 'button';
    btnToggle.className = 'ss-chevron';
    btnToggle.setAttribute('aria-label', 'Show template list');
    btnToggle.tabIndex = -1;
    btnToggle.innerHTML =
      '<svg class="ss-chevron-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><polyline points="6 9 12 15 18 9"/></svg>';

    const dropdown = document.createElement('div');
    dropdown.className = 'ss-dropdown';

    const dropdownHead = document.createElement('div');
    dropdownHead.className = 'ss-dropdown-head';

    const dropdownMeta = document.createElement('span');
    dropdownMeta.className = 'ss-dropdown-meta';

    const list = document.createElement('div');
    list.className = 'ss-list';
    list.id = listId;
    list.setAttribute('role', 'listbox');

    dropdownHead.appendChild(dropdownMeta);
    dropdown.appendChild(dropdownHead);
    dropdown.appendChild(list);

    const actions = document.createElement('div');
    actions.className = 'ss-actions';
    actions.appendChild(btnClear);
    actions.appendChild(btnToggle);

    control.appendChild(input);
    control.appendChild(actions);

    nativeSelect.classList.add('ss-native-hidden');
    const parent = nativeSelect.parentNode;
    parent.insertBefore(wrap, nativeSelect);
    wrap.appendChild(control);
    wrap.appendChild(dropdown);
    wrap.appendChild(nativeSelect);

    let options = [];
    let open = false;
    let activeIndex = -1;

    function getOptionButtons() {
      return Array.from(list.querySelectorAll('.ss-option:not(.ss-empty)'));
    }

    function updateClearVisibility() {
      btnClear.hidden = !nativeSelect.value || input.disabled;
    }

    function setOpenState(isOpen) {
      open = isOpen;
      wrap.classList.toggle('is-open', isOpen);
      dropdown.classList.toggle('is-open', isOpen);
      input.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
      btnToggle.setAttribute('aria-label', isOpen ? 'Hide template list' : 'Show template list');
    }

    function closeDropdown() {
      setOpenState(false);
      activeIndex = -1;
    }

    function openDropdown() {
      if (input.disabled) return;
      setOpenState(true);
      renderList(input.value);
    }

    function toggleDropdown() {
      if (open) closeDropdown();
      else {
        input.focus();
        openDropdown();
      }
    }

    function syncInputFromValue() {
      const opt = options.find((o) => o.value === nativeSelect.value);
      input.value = opt && opt.value ? opt.label : '';
      updateClearVisibility();
    }

    function selectOption(opt) {
      if (!opt) return;
      nativeSelect.value = opt.value;
      input.value = opt.label;
      closeDropdown();
      updateClearVisibility();
      nativeSelect.dispatchEvent(new Event('change', { bubbles: true }));
    }

    function clearSelection() {
      nativeSelect.value = '';
      input.value = '';
      closeDropdown();
      updateClearVisibility();
      nativeSelect.dispatchEvent(new Event('change', { bubbles: true }));
    }

    function setActiveIndex(idx) {
      const buttons = getOptionButtons();
      if (!buttons.length) {
        activeIndex = -1;
        return;
      }
      activeIndex = Math.max(0, Math.min(idx, buttons.length - 1));
      buttons.forEach((btn, i) => {
        const on = i === activeIndex;
        btn.classList.toggle('is-focused', on);
        btn.setAttribute('aria-selected', on ? 'true' : 'false');
        if (on) btn.scrollIntoView({ block: 'nearest' });
      });
    }

    function selectActiveOption() {
      const buttons = getOptionButtons();
      if (activeIndex < 0 || activeIndex >= buttons.length) return;
      const val = buttons[activeIndex].dataset.value;
      const opt = options.find((o) => o.value === val);
      selectOption(opt);
    }

    function updateDropdownMeta(matchedCount, query) {
      const total = options.length;
      const q = (query || '').trim();
      if (!total) {
        dropdownMeta.textContent = 'No templates loaded';
        return;
      }
      if (!q) {
        dropdownMeta.textContent =
          total === 1 ? '1 template' : `${total} templates — type to filter`;
      } else if (!matchedCount) {
        dropdownMeta.textContent = `No matches for “${q}”`;
      } else {
        dropdownMeta.textContent = `${matchedCount} of ${total} templates`;
      }
    }

    function renderList(filter) {
      const q = (filter || '').trim().toLowerCase();
      list.innerHTML = '';
      const matched = options.filter((o) => {
        if (!o.value) return false;
        return !q || o.label.toLowerCase().includes(q);
      });

      updateDropdownMeta(matched.length, filter);

      if (!matched.length) {
        const empty = document.createElement('div');
        empty.className = 'ss-option ss-empty';
        empty.setAttribute('role', 'presentation');
        empty.textContent = q ? 'No templates match your search' : 'No templates available';
        list.appendChild(empty);
        activeIndex = -1;
        return;
      }

      const queryPlain = (filter || '').trim();
      matched.forEach((o) => {
        const item = document.createElement('button');
        item.type = 'button';
        item.className = 'ss-option';
        item.setAttribute('role', 'option');
        item.dataset.value = o.value;
        if (o.value === nativeSelect.value) item.classList.add('is-selected');
        item.setAttribute('aria-selected', o.value === nativeSelect.value ? 'true' : 'false');
        item.innerHTML =
          '<span class="ss-option-label">' +
          highlightTemplateLabel(o.label, queryPlain) +
          '</span>' +
          (o.value === nativeSelect.value
            ? '<span class="ss-option-check" aria-hidden="true"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="20 6 9 17 4 12"/></svg></span>'
            : '');
        item.addEventListener('mousedown', (e) => e.preventDefault());
        item.addEventListener('click', () => selectOption(o));
        list.appendChild(item);
      });

      const selectedIdx = matched.findIndex((o) => o.value === nativeSelect.value);
      setActiveIndex(selectedIdx >= 0 ? selectedIdx : 0);
    }

    input.addEventListener('focus', () => openDropdown());
    input.addEventListener('input', () => {
      if (!open) openDropdown();
      else renderList(input.value);
      if (!input.value.trim()) {
        nativeSelect.value = '';
        updateClearVisibility();
      }
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeDropdown();
        syncInputFromValue();
        return;
      }
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (!open) openDropdown();
        else setActiveIndex(activeIndex + 1);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (!open) openDropdown();
        else setActiveIndex(activeIndex <= 0 ? 0 : activeIndex - 1);
        return;
      }
      if (e.key === 'Enter') {
        if (!open) return;
        e.preventDefault();
        selectActiveOption();
      }
    });

    btnToggle.addEventListener('click', (e) => {
      e.preventDefault();
      toggleDropdown();
    });

    btnClear.addEventListener('click', (e) => {
      e.preventDefault();
      clearSelection();
      input.focus();
    });

    document.addEventListener('click', (e) => {
      if (!wrap.contains(e.target)) {
        closeDropdown();
        syncInputFromValue();
      }
    });

    input.addEventListener('blur', () => {
      setTimeout(() => {
        if (!wrap.contains(document.activeElement)) syncInputFromValue();
      }, 150);
    });

    const api = {
      setOptions(opts) {
        options = opts.filter((o) => o.value);
        nativeSelect.innerHTML = '<option value=""></option>';
        options.forEach((o) => {
          const opt = document.createElement('option');
          opt.value = o.value;
          opt.textContent = o.label;
          nativeSelect.appendChild(opt);
        });
        syncInputFromValue();
        if (open) renderList(input.value);
      },
      getValue() {
        return nativeSelect.value;
      },
      setValue(val) {
        nativeSelect.value = val || '';
        syncInputFromValue();
      },
      setDisabled(disabled) {
        input.disabled = disabled;
        nativeSelect.disabled = disabled;
        btnToggle.disabled = disabled;
        btnClear.disabled = disabled;
        wrap.classList.toggle('is-disabled', disabled);
        if (disabled) closeDropdown();
      },
      setLoading(text) {
        options = [];
        nativeSelect.innerHTML = '<option value=""></option>';
        input.value = '';
        input.placeholder = text;
        input.disabled = true;
        btnToggle.disabled = true;
        btnClear.disabled = true;
        wrap.classList.add('is-disabled');
        closeDropdown();
      },
      clearLoading() {
        input.disabled = false;
        btnToggle.disabled = false;
        btnClear.disabled = false;
        wrap.classList.remove('is-disabled');
        input.placeholder = TEMPLATE_PLACEHOLDER;
        updateClearVisibility();
      },
    };

    searchableSelectRegistry.set(nativeSelect, api);
    return api;
  }

  function getSearchableSelect(nativeSelect) {
    return searchableSelectRegistry.get(nativeSelect) || attachSearchableSelect(nativeSelect);
  }

  function getTemplateValue(nativeSelect) {
    if (!nativeSelect) return '';
    const api = searchableSelectRegistry.get(nativeSelect);
    return api ? api.getValue() : nativeSelect.value;
  }

  function uuid() {
    return crypto.randomUUID ? crypto.randomUUID() : 'id-' + Math.random().toString(36).slice(2, 11);
  }

  function sanitizeRuleName(s) {
    return String(s)
      .replace(/[^\w\s-]/g, '')
      .replace(/\s+/g, '_')
      .slice(0, 80);
  }

  function delayToSeconds(value, unit) {
    const v = Number(value) || 0;
    if (unit === 'seconds') return v;
    if (unit === 'minutes') return v * 60;
    if (unit === 'hours') return v * 3600;
    if (unit === 'days') return v * 86400;
    return v * 3600;
  }

  function buildWait(delayValue, delayUnit) {
    const durationSec = delayToSeconds(delayValue, delayUnit);
    return {
      type: 'delay',
      duration: durationSec,
      formInputs: { delayValue: Number(delayValue) || 0, delayDuration: delayUnit },
    };
  }

  function getCookie() {
    return ($('#cookieInput') || {}).value?.trim() || '';
  }

  const SETUP_FETCH_STEPS = [
    { id: 'session', label: 'Organization session', done: () => !!getCookie() },
    { id: 'orgToken', label: 'Organization token', done: () => !!($('#orgToken') || {}).value?.trim() },
    { id: 'secret', label: 'Secret token', done: () => !!($('#xSecretToken') || {}).value?.trim() },
  ];

  /** Required before Fetch Template is enabled or templates are requested. */
  function getTemplateFetchMissing() {
    return SETUP_FETCH_STEPS.filter((s) => !s.done()).map((s) => s.label);
  }

  function hasTemplateFetchPrerequisites() {
    return getTemplateFetchMissing().length === 0;
  }

  /** Setup complete — unlock journey sections below. */
  function isSetupComplete() {
    return hasTemplateFetchPrerequisites() && hasTemplatesLoaded();
  }

  const SETUP_BLOCKERS = [
    { label: 'Organization session', target: 'cookieInput', check: () => !!getCookie() },
    { label: 'API credentials', target: 'orgToken', check: () => isApiCredentialsComplete() },
    { label: 'Fetch WhatsApp templates', target: 'btnLoadTemplates', check: () => hasTemplatesLoaded() },
  ];

  function getSetupIncompleteItems() {
    return SETUP_BLOCKERS.filter((b) => !b.check()).map(({ label, target }) => ({ label, target }));
  }

  function focusSetupTarget(targetId) {
    const panel = $('#panelSetup');
    if (panel) panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
    const el = document.getElementById(targetId);
    if (!el) return;
    if (typeof el.focus === 'function') {
      try {
        el.focus({ preventScroll: true });
      } catch {
        el.focus();
      }
    }
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  let journeyRevealPlayed = false;

  function updateJourneyWorkspaceVisibility() {
    const below = $('#journeyBelow');
    const gate = $('#setupLockedGate');
    const list = $('#setupLockedList');
    const msg = $('#setupLockedMessage');
    const complete = isSetupComplete();

    if (gate) {
      gate.classList.toggle('is-hidden', complete);
      if (!complete) {
        const pending = getSetupIncompleteItems();
        if (msg) {
          msg.textContent =
            pending.length === 1
              ? `Still needed: ${pending[0].label}. Click below to jump there.`
              : 'Complete all setup steps above to configure journeys.';
        }
        if (list) {
          list.innerHTML = pending
            .map(
              (item) =>
                `<li class="setup-locked-item"><button type="button" class="setup-locked-jump" data-setup-target="${escapeAttr(item.target)}">${escapeHtml(item.label)}</button></li>`
            )
            .join('');
        }
      }
    }

    if (below) {
      const wasLocked = below.classList.contains('is-locked');
      below.classList.toggle('is-locked', !complete);
      below.classList.toggle('is-unlocked', complete);
      below.setAttribute('aria-hidden', complete ? 'false' : 'true');

      if (complete && wasLocked && !journeyRevealPlayed) {
        journeyRevealPlayed = true;
        below.classList.add('is-revealing');
        $$('.journey-section', below).forEach((el, i) => {
          el.style.animationDelay = `${0.08 + i * 0.1}s`;
        });
        setTimeout(() => below.classList.remove('is-revealing'), 1200);
      }
      if (!complete) journeyRevealPlayed = false;
    }

    document.body.classList.toggle('setup-complete', complete);
  }

  function markSetupFieldStates() {
    SETUP_FETCH_STEPS.forEach((step) => {
      const block = document.querySelector(`.setup-field-block[data-setup-field="${step.id}"]`);
      if (!block) return;
      const complete = step.done();
      block.classList.toggle('is-complete', complete);
      const control = block.querySelector('input, textarea, select');
      if (!control) return;
      control.classList.toggle('field-complete', complete);
      const touched = control.dataset.touched === '1';
      control.classList.toggle('field-incomplete', touched && !complete);
      control.setAttribute('aria-invalid', touched && !complete ? 'true' : 'false');
    });
  }

  function isApiCredentialsComplete() {
    return (
      !!($('#orgToken') || {}).value?.trim() && !!($('#xSecretToken') || {}).value?.trim()
    );
  }

  function renderSetupProgress() {
    const nav = $('#setupChecklist');
    if (!nav) return;

    const progress = [
      { label: 'Session', done: !!getCookie() },
      { label: 'API keys', done: isApiCredentialsComplete() },
      { label: 'Templates', done: hasTemplatesLoaded() },
    ];

    nav.innerHTML = progress
      .map((item, i) => {
        const ok = item.done;
        const connector =
          i < progress.length - 1 ? '<span class="setup-progress-line" aria-hidden="true"></span>' : '';
        return `<div class="setup-progress-item${ok ? ' is-done' : ''}">
          <span class="setup-progress-dot" aria-hidden="true">${ok ? '✓' : i + 1}</span>
          <span class="setup-progress-label">${escapeHtml(item.label)}</span>
        </div>${connector}`;
      })
      .join('');

    const stepDone = {
      1: !!getCookie(),
      2: isApiCredentialsComplete(),
      3: hasTemplatesLoaded(),
    };
    let activeAssigned = false;
    $$('.setup-step').forEach((step) => {
      const n = step.dataset.setupStep;
      const done = stepDone[n];
      step.classList.toggle('is-done', !!done);
      const active = !activeAssigned && !done;
      step.classList.toggle('is-active', active);
      if (active) activeAssigned = true;
    });
  }

  function setFetchButtonLabel(mode) {
    const text = $('#btnLoadTemplates')?.querySelector('.btn-fetch-text');
    if (!text) return;
    if (mode === 'loading') text.textContent = 'Fetching…';
    else if (mode === 'refetch') text.textContent = 'Refetch templates';
    else text.textContent = 'Fetch templates';
  }

  function updateFetchTemplateButton() {
    const btn = $('#btnLoadTemplates');
    if (!btn || btn.classList.contains('is-loading')) return;
    const missing = getTemplateFetchMissing();
    const ready = missing.length === 0;
    const loaded = hasTemplatesLoaded();
    btn.disabled = !ready;
    btn.classList.toggle('is-ready', ready && !loaded);
    btn.classList.toggle('has-templates', loaded);
    setFetchButtonLabel(loaded ? 'refetch' : 'idle');
    btn.title = ready
      ? loaded
        ? 'Load templates again from API'
        : 'Fetch WhatsApp templates from Template Search API'
      : `Complete: ${missing.join(' · ')}`;
  }

  function updateTemplateFetchUi() {
    markSetupFieldStates();
    renderSetupProgress();
    updateFetchTemplateButton();
    const pill = $('#templateLoadStatus');
    const btn = $('#btnLoadTemplates');
    if (pill && !btn?.classList.contains('is-loading')) {
      const missing = getTemplateFetchMissing();
      const done = SETUP_FETCH_STEPS.length - missing.length;
      if (missing.length) {
        pill.className = 'fetch-status-pill is-waiting';
        pill.textContent = `${done}/${SETUP_FETCH_STEPS.length} required`;
      } else if (!hasTemplatesLoaded()) {
        pill.className = 'fetch-status-pill is-ready';
        pill.textContent = 'Ready to fetch';
      } else {
        pill.className = 'fetch-status-pill is-ok';
      }
    }
    updateJourneyWorkspaceVisibility();
  }

  function bindSetupFieldTouch(el) {
    if (!el || el.dataset.touchBound === '1') return;
    el.dataset.touchBound = '1';
    el.addEventListener('blur', () => {
      el.dataset.touched = '1';
      updateTemplateFetchUi();
    });
  }

  function bindSetupUx() {
    bindSetupFieldTouch($('#cookieInput'));
    bindSetupFieldTouch($('#orgToken'));
    bindSetupFieldTouch($('#xSecretToken'));

    $('#btnPasteCookies')?.addEventListener('click', async () => {
      try {
        const text = await navigator.clipboard.readText();
        const ta = $('#cookieInput');
        if (!ta || !text?.trim()) {
          setSetupStatus('Clipboard is empty', 'warn');
          return;
        }
        ta.value = text.trim();
        ta.dataset.touched = '1';
        onTemplateSetupInput();
        setSetupStatus('Pasted organization session from clipboard', 'success');
      } catch {
        setSetupStatus('Allow clipboard access or paste manually (⌘V)', 'warn');
      }
    });

    $('#btnClearCookies')?.addEventListener('click', () => {
      const ta = $('#cookieInput');
      if (!ta) return;
      ta.value = '';
      ta.dataset.touched = '1';
      onTemplateSetupInput();
      setSetupStatus('Cleared organization session', 'info');
    });

    $('#setupLockedList')?.addEventListener('click', (e) => {
      const btn = e.target.closest('.setup-locked-jump');
      if (btn?.dataset.setupTarget) focusSetupTarget(btn.dataset.setupTarget);
    });

    $('#btnToggleSecret')?.addEventListener('click', () => {
      const input = $('#xSecretToken');
      const btn = $('#btnToggleSecret');
      if (!input || !btn) return;
      const show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      btn.textContent = show ? 'Hide' : 'Show';
      btn.setAttribute('aria-label', show ? 'Hide secret token' : 'Show secret token');
      btn.setAttribute('aria-pressed', show ? 'true' : 'false');
    });
  }

  function getEngageBase() {
    const v = ($('#engageBaseUrl') || {}).value?.trim().replace(/\/$/, '');
    return v || DEFAULT_ENGAGE_BASE;
  }

  function buildQueryString(query) {
    if (!query || typeof query !== 'object') return '';
    const params = new URLSearchParams();
    Object.entries(query).forEach(([key, val]) => {
      if (Array.isArray(val)) val.forEach((v) => params.append(key, String(v)));
      else if (val != null) params.set(key, String(val));
    });
    const s = params.toString();
    return s ? `?${s}` : '';
  }

  /** Calls the real API URL (shows in Network tab, not localhost proxy). */
  async function fetchDirect(url, { method = 'GET', body, headers = {} }) {
    const init = { method, headers: { ...headers } };
    if (body != null && method !== 'GET') {
      init.body = typeof body === 'string' ? body : JSON.stringify(body);
    }
    const res = await fetch(url, init);
    const text = await res.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = { raw: text };
    }
    return { ok: res.ok, status: res.status, data, message: !res.ok ? res.statusText : '' };
  }

  /**
   * Engage APIs (rule create, templates) — cookies sent as Cookie header via local proxy.
   * Browsers block setting Cookie on cross-origin fetch; proxy forwards Org cookies textarea.
   */
  async function fetchEngage({ method, path, body, query }) {
    const cookie = getCookie();
    if (!cookie) throw new Error('Paste session cookies first');
    const res = await fetch('/api/engage-proxy', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        baseUrl: getEngageBase(),
        path,
        method,
        query,
        body,
        cookie,
      }),
    });
    const wrapped = await res.json();
    if (!res.ok && wrapped.error && !wrapped.status) {
      return { ok: false, status: res.status, data: wrapped, message: wrapped.error };
    }
    return {
      ok: Boolean(wrapped.ok),
      status: wrapped.status || res.status,
      data: wrapped.data,
      message: wrapped.message || wrapped.error || '',
    };
  }

  async function fetchGoTemplateSearch({ orgToken, secretToken }) {
    return fetchDirect(GO_TEMPLATE_SEARCH_URL, {
      method: 'POST',
      body: {
        org_token: orgToken,
        created_for_entity: 'AUTOMATION',
        status: 'ACTIVE',
      },
      headers: {
        Accept: 'application/json, text/plain, */*',
        'Content-Type': 'application/json',
        'x-secret-token': secretToken,
      },
    });
  }

  function normalizeTemplatesFromGoApi(data) {
    let list = (data && data.data) || [];
    if (list && !Array.isArray(list) && Array.isArray(list.data)) list = list.data;
    if (!Array.isArray(list)) return [];
    return list.map((t) => ({
      ...t,
      uuid: t.uuid || t.template_uuid || t.id,
      name: t.template_name || t.name || t.title,
      title: t.template_name || t.name || t.title,
    }));
  }

  /* Future: GET /whatsapp/templates via Engage cookies
  function normalizeTemplatesFromEngageApi(data) {
    let templates = (data && data.templates) || [];
    if (Array.isArray(templates) && templates.length && templates[0].uuid) return templates;
    if (data && data.dataNode) return data.dataNode;
    return templates;
  }
  */

  function fillTemplateDropdowns(templates) {
    const opts = [];
    templates.forEach((t) => {
      const u = t.uuid || t.template_uuid || t.id;
      const name = t.name || t.template_name || t.title || u;
      if (u) opts.push({ value: u, label: name });
    });

    $$('.template-select').forEach((sel) => {
      const api = getSearchableSelect(sel);
      const prev = api.getValue();
      api.clearLoading();
      api.setOptions(opts);
      if (prev) api.setValue(prev);
    });
    $('#templateLoadStatus').textContent = `${templates.length} templates loaded`;
    refreshAllCreateButtons();
    updateAgentPanel();
  }

  function toggleTemplateModeUi() {
    $$('.go-template-only').forEach((el) => {
      el.style.display = '';
    });
    /* Future: Engage GET template mode
    const mode = $('#templateApiMode').value;
    $$('.engage-template-only').forEach((el) => {
      el.style.display = mode === 'engage' ? '' : 'none';
    });
    $$('.go-template-only').forEach((el) => {
      el.style.display = mode === 'go' ? '' : 'none';
    });
    */
  }

  function minimalActionData(id, actionType) {
    // Engage editor: terminal shapes use elementType "action" (actionType stays whatsapp/email/…).
    const elementType = actionType === 'initial' ? 'initial' : 'action';
    return {
      actionType,
      elementType,
      shapeColor: actionType === 'initial' ? '#fe8f4f' : '#25D366',
      labelText: actionType === 'initial' ? 'Start' : 'WhatsApp',
      strokeColor: actionType === 'initial' ? '#643b3b' : '#128C7E',
      options: actionType === 'whatsapp' ? ['select_existing', 'create_new'] : null,
      select_existing_type: actionType === 'whatsapp' ? 'dropdown' : null,
      create_new_type: actionType === 'whatsapp' ? 'open_editor_window' : null,
      templatesFetchUrl: '',
      createNewTemplateUrl: '',
      optionsType: 'radio',
      iconUrl:
        actionType === 'initial'
          ? '/assets/img/flows/start-shape-initial.svg'
          : '/assets/img/flows/whatsapp-shape-initial.svg',
      connectableShapeTypes:
        actionType === 'whatsapp' ? ['condition', 'delay'] : ['delay', 'action', 'thirdParty'],
      tooltipDesc: '',
      availableActionEvents: null,
      ports: [
        {
          groupName: actionType === 'initial' ? 'out' : 'in',
          position: actionType === 'initial' ? 'bottom' : 'top',
          labelPosition: 'right',
          magnet: actionType === 'whatsapp',
        },
      ],
      templateEditUrl: '',
      id,
    };
  }

  function minimalDelayActionData(id) {
    return {
      actionType: 'delay',
      elementType: 'delay',
      shapeColor: '#5755a1',
      labelText: 'Delay',
      strokeColor: '#000000',
      options: null,
      select_existing_type: null,
      create_new_type: null,
      templatesFetchUrl: '',
      createNewTemplateUrl: '',
      optionsType: 'radio',
      iconUrl: '/assets/img/flows/delay-shape-initial.svg',
      connectableShapeTypes: ['action', 'thirdParty'],
      tooltipDesc:
        'Provide the delay to trigger the following action after the desired duration. Set delay to 0 (zero) to trigger the following action immediately.',
      availableActionEvents: null,
      ports: [
        { groupName: 'in', position: 'top', labelPosition: 'right', magnet: 'passive' },
        { groupName: 'out', position: 'bottom', labelPosition: 'right', magnet: true },
      ],
      templateEditUrl: '',
      id,
    };
  }

  async function loadActualCurlGraphTemplate() {
    const res = await fetch('/actual-curl-graph.json');
    if (!res.ok) throw new Error(`Failed to load graph template (${res.status})`);
    actualCurlGraphTemplate = await res.json();
  }

  /** Clone graphData from actual curl; remap UUIDs; drop embedded template list on action cell. */
  function buildGraphFromActualCurl() {
    if (!actualCurlGraphTemplate) {
      throw new Error('Graph template not loaded — refresh the page');
    }
    const idMap = new Map();
    const remapString = (val) => {
      if (typeof val === 'string' && UUID_RE.test(val)) {
        if (!idMap.has(val)) idMap.set(val, uuid());
        return idMap.get(val);
      }
      return val;
    };
    const remap = (obj) => {
      if (obj == null) return obj;
      if (typeof obj === 'string') return remapString(obj);
      if (Array.isArray(obj)) return obj.map(remap);
      if (typeof obj === 'object') {
        const out = {};
        for (const [k, v] of Object.entries(obj)) {
          if (k === 'templates') continue;
          out[k] = remap(v);
        }
        return out;
      }
      return obj;
    };
    const graphData = remap(JSON.parse(JSON.stringify(actualCurlGraphTemplate)));
    const initialId = idMap.get(ACTUAL_CURL_REF_IDS.initial);
    const delayId = idMap.get(ACTUAL_CURL_REF_IDS.delay);
    const actionId = idMap.get(ACTUAL_CURL_REF_IDS.action);
    if (!initialId || !delayId || !actionId) {
      throw new Error('Graph template missing expected initial/delay/action cells');
    }
    return { graphData, initialId, delayId, actionId };
  }

  /**
   * Build POST /rest/v1/eventserver/rule payload for one product title.
   */
  function getAudienceType() {
    const checked = document.querySelector('input[name="audienceType"]:checked');
    const v = checked?.value || 'identified';
    return v === 'all' ? 'all' : 'identified';
  }

  function buildJourneyPayload({
    ruleName,
    eventApiName,
    productTitle,
    paymentMethod,
    templateUUID,
    delayValue,
    delayUnit,
    audienceType,
  }) {
    const { graphData, initialId, delayId, actionId } = buildGraphFromActualCurl();
    const messageWait = buildWait(delayValue, delayUnit);

    const criteria = [
      { property: 'EventName', operator: 'Equals', value: [eventApiName], audienceType: false },
      {
        property: 'EventValue',
        operator: 'Equals',
        keys: ['$.data.line_items[*].title', '$.data.financial_status'],
        keysOperator: ['Contains', 'Equals'],
        value: [productTitle, paymentMethod],
        matchKeysIndependently: true,
      },
    ];

    const beginsWith = {
      action: { type: 'initial', templateUUID: '' },
      ruleType: 'EVENT',
      liveSegmentId: null,
      nextActionCondition: { criteria },
      elementId: initialId,
      nextElementIds: [delayId],
      previousElementIds: [],
      wait: buildWait(0, 'hours'),
      reach: 0,
      actionData: minimalActionData(initialId, 'initial'),
      nextTriggeredElements: {},
      triggerAt: '',
      audienceType: audienceType === 'all' ? 'all' : 'identified',
    };

    const delayNode = {
      action: { type: 'delay', templateUUID: '' },
      ruleType: 'EVENT',
      liveSegmentId: null,
      nextActionCondition: { criteria: [] },
      elementId: delayId,
      nextElementIds: [actionId],
      previousElementIds: ['beginsWith'],
      wait: messageWait,
      reach: 0,
      actionData: minimalDelayActionData(delayId),
      nextTriggeredElements: {},
      triggerAt: '',
    };

    const whatsappNode = {
      action: { type: 'whatsapp', templateUUID: templateUUID || '' },
      ruleType: 'EVENT',
      liveSegmentId: null,
      nextActionCondition: { criteria: [] },
      elementId: actionId,
      nextElementIds: [],
      previousElementIds: [delayId],
      wait: { ...messageWait, formInputs: { ...messageWait.formInputs } },
      reach: 0,
      actionData: minimalActionData(actionId, 'whatsapp'),
      nextTriggeredElements: {},
      triggerAt: '',
    };

    return {
      criteria,
      graphData,
      formData: {
        beginsWith,
        [delayId]: delayNode,
        [actionId]: whatsappNode,
      },
      timer: { occurrences: 1, duration: '0', durationType: 'DAYS' },
      actionProps: {
        goal: { hasGoal: false, eventName: '', eventValue: [] },
        scheduler: {
          isScheduled: false,
          isEnableScheduled: false,
          isDisableScheduled: false,
          enableAtDateTime: 0,
          disableAtDateTime: 0,
          isEnableRevenue: true,
        },
        followedBy: { operator: '', eventName: '', expiry: '', timeUnit: '' },
      },
      version: 'v2',
      ruleName,
      description: '',
      ruleStatus: '',
      ruleType: 'EVENT',
      evalIfLoggedIn: false,
      liveSegmentId: null,
      enableRevenueDateTime: new Date().toISOString(),
      enableRevenue: true,
    };
  }

  function renderTitleCheckboxes(sectionEl, titles) {
    const box = $('.title-list', sectionEl);
    if (!box) return;
    box.innerHTML = '';
    if (!titles.length) {
      box.innerHTML = '<span class="title-list-empty muted">No product titles loaded</span>';
      $('.title-count', sectionEl).textContent = '0 titles';
      return;
    }
    titles.forEach((title) => {
      const label = document.createElement('label');
      label.className = 'title-chip';
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.checked = true;
      input.dataset.title = title;
      const span = document.createElement('span');
      span.textContent = title;
      label.appendChild(input);
      label.appendChild(span);
      box.appendChild(label);
    });
    $('.title-count', sectionEl).textContent = `${titles.length} titles`;
    updateSectionCreateButton(sectionEl);
  }

  function escapeHtml(s) {
    const d = document.createElement('div');
    d.textContent = s;
    return d.innerHTML;
  }

  function escapeAttr(s) {
    return String(s).replace(/"/g, '&quot;');
  }

  function getSelectedTitles(sectionEl) {
    return $$('.title-list input[type=checkbox]:checked', sectionEl).map((el) => el.dataset.title);
  }

  function readSectionConfig(sectionEl) {
    return {
      eventApiName: $('.event-select', sectionEl).value,
      payment: $('.payment-select', sectionEl).value,
      delayValue: $('.delay-value', sectionEl).value,
      delayUnit: $('.delay-unit', sectionEl).value,
      rulePrefix: $('.rule-prefix', sectionEl).value.trim(),
      templateUUID: getTemplateValue($('.template-select', sectionEl)),
      sectionTitle:
        sectionEl.dataset.sectionTitle ||
        $('.section-heading', sectionEl)?.textContent?.trim() ||
        '',
      sectionId: sectionEl.dataset.sectionId,
    };
  }

  /** Required before Create journeys is enabled. */
  function getSectionMissingRequirements(sectionEl) {
    const missing = [];
    if (!getCookie()) missing.push('Organization session (cookies)');
    if (!actualCurlGraphTemplate) missing.push('Graph template still loading');
    const cfg = readSectionConfig(sectionEl);
    if (!cfg.rulePrefix) missing.push('Rule name prefix');
    if (!cfg.templateUUID) missing.push('WhatsApp template');
    const titleInputs = $$('.title-list input[type=checkbox]', sectionEl);
    if (!titleInputs.length) missing.push('Product titles');
    else if (!getSelectedTitles(sectionEl).length) missing.push('Select at least one title');
    return missing;
  }

  function updateSectionCreateButton(sectionEl) {
    const btn = $('.btn-create', sectionEl);
    if (!btn) return;
    if (btn.dataset.running === '1') return;
    const missing = getSectionMissingRequirements(sectionEl);
    const ready = missing.length === 0;
    btn.disabled = !ready;
    btn.title = ready ? '' : `Complete required fields: ${missing.join(' · ')}`;
  }

  function refreshAllCreateButtons() {
    $$('.journey-section').forEach(updateSectionCreateButton);
    updateAgentPanel();
  }

  function bindSectionValidation(sectionEl) {
    const refresh = () => updateSectionCreateButton(sectionEl);
    const onEventPaymentChange = () => {
      syncRulePrefixFromEventPayment(sectionEl);
      refresh();
    };
    $('.event-select', sectionEl)?.addEventListener('change', onEventPaymentChange);
    $('.payment-select', sectionEl)?.addEventListener('change', onEventPaymentChange);
    $('.rule-prefix', sectionEl)?.addEventListener('input', refresh);
    $('.template-select', sectionEl)?.addEventListener('change', refresh);
    $('.title-list', sectionEl)?.addEventListener('change', refresh);
    sectionEl.querySelector('.btn-select-all')?.addEventListener('click', () => setTimeout(refresh, 0));
    sectionEl.querySelector('.btn-select-none')?.addEventListener('click', () => setTimeout(refresh, 0));
    refresh();
  }

  async function runPool(items, worker, limit) {
    const results = [];
    let i = 0;
    async function next() {
      while (i < items.length) {
        const idx = i++;
        results[idx] = await worker(items[idx], idx);
      }
    }
    const workers = Array.from({ length: Math.min(limit, items.length) }, () => next());
    await Promise.all(workers);
    return results;
  }

  async function createJourneysForSection(sectionEl) {
    const cfg = readSectionConfig(sectionEl);
    const titles = getSelectedTitles(sectionEl);

    if (!getCookie()) {
      setRunStatus('Paste cookies before creating journeys', 'error');
      scrollToRunDashboard();
      return;
    }
    if (!cfg.templateUUID) {
      setRunStatus('Select a WhatsApp template for this section', 'error');
      return;
    }
    if (!titles.length) {
      setRunStatus('Select at least one product title', 'error');
      return;
    }
    if (!cfg.rulePrefix) {
      setRunStatus('Enter a rule name prefix', 'error');
      return;
    }

    const btn = $('.btn-create', sectionEl);
    btn.dataset.running = '1';
    btn.disabled = true;
    scrollToRunDashboard();
    setRunStatus(`Creating ${titles.length} journeys for ${cfg.sectionTitle}…`, 'info');
    updateProgress(0, titles.length);

    const jobs = titles.map((title) => ({
      title,
      ruleName: `${cfg.rulePrefix}_${sanitizeRuleName(title)}`,
      payload: buildJourneyPayload({
        ruleName: `${cfg.rulePrefix}_${sanitizeRuleName(title)}`,
        eventApiName: cfg.eventApiName,
        productTitle: title,
        paymentMethod: cfg.payment,
        templateUUID: cfg.templateUUID,
        delayValue: cfg.delayValue,
        delayUnit: cfg.delayUnit,
        audienceType: getAudienceType(),
      }),
    }));

    let done = 0;
    const batchResults = await runPool(
      jobs,
      async (job) => {
        const start = Date.now();
        let row = {
          section: cfg.sectionTitle,
          sectionId: cfg.sectionId,
          title: job.title,
          ruleName: job.ruleName,
          httpStatus: 0,
          success: false,
          message: '',
          durationMs: 0,
          response: null,
        };
        try {
          const apiRes = await fetchEngage({
            method: 'POST',
            path: '/rest/v1/eventserver/rule',
            body: job.payload,
          });
          row.durationMs = Date.now() - start;
          row.httpStatus = apiRes.status || 0;
          row.response = apiRes.data;
          const data = apiRes.data;
          if (apiRes.ok && data && (data.status === 'success' || data.uuid)) {
            row.success = true;
            row.message = data.uuid ? `uuid: ${data.uuid}` : 'success';
          } else {
            row.message =
              (data && (data.message || data.error)) ||
              apiRes.message ||
              `HTTP ${row.httpStatus}`;
          }
        } catch (e) {
          row.durationMs = Date.now() - start;
          row.message = e.message || String(e);
        }
        done++;
        updateProgress(done, titles.length);
        appendResultRow(row);
        runResults.push(row);
        refreshDashboard();
        return row;
      },
      CONCURRENCY
    );

    delete btn.dataset.running;
    updateSectionCreateButton(sectionEl);
    const ok = batchResults.filter((r) => r.success).length;
    const fail = batchResults.length - ok;
    setRunStatus(`Done: ${ok} succeeded, ${fail} failed (${cfg.sectionTitle})`, fail ? 'warn' : 'success');
    updateProgress(titles.length, titles.length);
    if (ok > 0) {
      requestAnimationFrame(() => scrollToRunDashboard());
    }
  }

  function applyStatusStrip(el, msg, type) {
    if (!el) return;
    el.textContent = msg;
    el.className = `status-strip status-${type || 'info'}`;
    if (el.id === 'setupStatus') {
      el.classList.add('setup-status-bar');
    } else if (el.id === 'globalStatus') {
      el.classList.add('run-status-bar');
    }
  }

  function setSetupStatus(msg, type) {
    applyStatusStrip($('#setupStatus'), msg, type);
  }

  function setRunStatus(msg, type) {
    applyStatusStrip($('#globalStatus'), msg, type);
  }

  /** @param {'setup'|'run'} [channel] */
  function setStatus(msg, type, channel = 'setup') {
    if (channel === 'run') setRunStatus(msg, type);
    else setSetupStatus(msg, type);
  }

  function scrollToRunDashboard() {
    const el = $('#runDashboard') || $('.panel-results');
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  const AGENT_STEPS = [
    { id: 'graph', label: 'Flow graph template' },
    { id: 'templates', label: 'WhatsApp templates' },
    { id: 'titles', label: 'Product titles' },
    { id: 'session', label: 'Organization session' },
  ];

  function hasTemplatesLoaded() {
    const sel = document.querySelector('.template-select');
    return !!(sel && sel.options && sel.options.length > 1);
  }

  function getAgentStepState() {
    return {
      graph: !!actualCurlGraphTemplate,
      templates: hasTemplatesLoaded(),
      titles: productTitles.length > 0,
      session: !!getCookie(),
    };
  }

  /** Agentic hero panel — read-only readiness (no logic change). */
  function updateAgentPanel() {
    const panel = $('.hero-agent');
    const stepsEl = $('#agentSteps');
    const statusEl = $('#agentStatusText');
    const footnoteEl = $('#agentFootnote');
    if (!panel || !stepsEl) return;

    const state = getAgentStepState();
    const done = AGENT_STEPS.filter((s) => state[s.id]).length;
    const total = AGENT_STEPS.length;
    const allReady = done === total;

    panel.classList.remove('is-ready', 'is-waiting');
    if (allReady) panel.classList.add('is-ready');
    else if (done > 0) panel.classList.add('is-waiting');

    if (statusEl) {
      if (allReady) statusEl.textContent = 'Ready to run';
      else if (done === 0) statusEl.textContent = 'Initializing…';
      else statusEl.textContent = `Setup ${done}/${total}`;
    }

    stepsEl.innerHTML = AGENT_STEPS.map((step) => {
      const ok = state[step.id];
      return `<li class="agent-step${ok ? ' is-done' : ''}">
        <span class="agent-step-icon" aria-hidden="true">${ok ? '✓' : '·'}</span>
        <span>${escapeHtml(step.label)}</span>
      </li>`;
    }).join('');

    if (footnoteEl) {
      if (allReady) {
        footnoteEl.textContent = `${productTitles.length} titles loaded · pick template & create journeys below.`;
      } else if (!state.session) {
        footnoteEl.textContent = 'Paste org cookies in Setup to unlock journey create.';
      } else if (!state.templates) {
        footnoteEl.textContent =
          hasTemplateFetchPrerequisites()
            ? 'Click Fetch templates to load WhatsApp templates.'
            : 'Complete the 3 setup steps above, then fetch templates.';
      } else if (!state.titles) {
        footnoteEl.textContent = 'Product titles still loading…';
      } else {
        footnoteEl.textContent = 'Finishing flow template sync…';
      }
    }
  }

  function updateProgress(done, total) {
    const bar = $('#progressBar');
    const label = $('#progressLabel');
    const wrap = $('#runProgressWrap');
    const pct = total ? Math.round((done / total) * 100) : 0;
    if (bar) bar.style.width = `${pct}%`;
    if (label) label.textContent = total ? `${done} / ${total} (${pct}%)` : '';
    if (wrap) {
      const active = total > 0;
      wrap.classList.toggle('is-active', active);
      wrap.setAttribute('aria-hidden', active ? 'false' : 'true');
    }
  }

  function hideResultsEmptyRow() {
    $('#resultsEmptyRow')?.remove();
  }

  function showResultsEmptyRow() {
    const tbody = $('#resultsBody');
    if (!tbody || $('#resultsEmptyRow')) return;
    const tr = document.createElement('tr');
    tr.id = 'resultsEmptyRow';
    tr.className = 'results-empty-row';
    tr.innerHTML =
      '<td colspan="6" class="results-empty-cell muted">No runs yet. Configure a journey and use Create journeys for selected titles.</td>';
    tbody.appendChild(tr);
  }

  const RESPONSE_MODAL_ICONS = {
    success:
      '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>',
    fail:
      '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true"><path d="M18 6L6 18M6 6l12 12"/></svg>',
  };

  let responseModalLastFocus = null;

  function buildResponseDetailRows(row) {
    const data = row.response && typeof row.response === 'object' ? row.response : {};
    const rows = [
      ['Product title', row.title],
      ['Rule name', row.ruleName],
      ['Section', row.section],
      ['HTTP status', String(row.httpStatus || '—')],
      ['Duration', `${row.durationMs}ms`],
      ['Message', row.message || data.message || data.error || '—'],
    ];
    if (data.uuid) rows.push(['UUID', data.uuid]);
    if (data.id != null && data.id !== '') rows.push(['Rule ID', String(data.id)]);
    if (data.name && data.name !== row.ruleName) rows.push(['API name', data.name]);
    if (data.status) rows.push(['API status', data.status]);
    return rows;
  }

  function openResponseModal(row) {
    const modal = $('#responseModal');
    const header = $('#responseModalHeader');
    const icon = $('#responseModalIcon');
    const titleEl = $('#responseModalTitle');
    const subEl = $('#responseModalSub');
    const detailsEl = $('#responseModalDetails');
    const jsonEl = $('#responseModalJson');
    if (!modal || !header || !titleEl) return;

    const ok = row.success;
    header.classList.remove('is-success', 'is-fail');
    header.classList.add(ok ? 'is-success' : 'is-fail');
    if (icon) icon.innerHTML = ok ? RESPONSE_MODAL_ICONS.success : RESPONSE_MODAL_ICONS.fail;

    const data = row.response && typeof row.response === 'object' ? row.response : {};
    titleEl.textContent = ok
      ? data.message || 'Rule created successfully'
      : data.message || data.error || row.message || 'Request failed';
    if (subEl) subEl.textContent = row.ruleName || row.title || '';

    if (detailsEl) {
      detailsEl.innerHTML = buildResponseDetailRows(row)
        .map(([label, value]) => {
          const display = value == null || value === '' ? '—' : String(value);
          const isMono = label === 'UUID' || label === 'Rule ID';
          return `<dt>${escapeHtml(label)}</dt><dd>${isMono ? `<code>${escapeHtml(display)}</code>` : escapeHtml(display)}</dd>`;
        })
        .join('');
    }

    if (jsonEl) {
      jsonEl.textContent =
        row.response != null ? JSON.stringify(row.response, null, 2) : 'No response body';
    }

    responseModalLastFocus = document.activeElement;
    modal.classList.remove('ui-hidden');
    modal.setAttribute('aria-hidden', 'false');
    document.body.classList.add('modal-open');
    modal.querySelector('[data-response-modal-close]')?.focus();
  }

  function closeResponseModal() {
    const modal = $('#responseModal');
    if (!modal) return;
    modal.classList.add('ui-hidden');
    modal.setAttribute('aria-hidden', 'true');
    document.body.classList.remove('modal-open');
    if (responseModalLastFocus && typeof responseModalLastFocus.focus === 'function') {
      responseModalLastFocus.focus();
    }
    responseModalLastFocus = null;
  }

  function bindResponseModal() {
    const modal = $('#responseModal');
    if (!modal || modal.dataset.bound === '1') return;
    modal.dataset.bound = '1';

    modal.querySelectorAll('[data-response-modal-close]').forEach((el) => {
      el.addEventListener('click', closeResponseModal);
    });

    $('#btnCopyResponseJson')?.addEventListener('click', async () => {
      const text = $('#responseModalJson')?.textContent || '';
      if (!text) return;
      try {
        await navigator.clipboard.writeText(text);
        setRunStatus('Copied API response to clipboard', 'success');
      } catch {
        setRunStatus('Could not copy — select text in the dialog manually', 'warn');
      }
    });

    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || modal.classList.contains('ui-hidden')) return;
      e.preventDefault();
      closeResponseModal();
    });
  }

  function resultCellClip(text) {
    const s = String(text ?? '');
    return `<span class="result-clip" title="${escapeAttr(s)}">${escapeHtml(s)}</span>`;
  }

  function appendResultRow(row) {
    const tbody = $('#resultsBody');
    if (!tbody) return;
    hideResultsEmptyRow();
    const tr = document.createElement('tr');
    tr.className = row.success ? 'row-ok' : 'row-fail';
    tr.innerHTML = `
      <td class="col-num">${tbody.children.length + 1}</td>
      <td class="col-product">
        <span class="result-title">${resultCellClip(row.title)}</span>
        <span class="result-rule">${resultCellClip(row.ruleName)}</span>
      </td>
      <td class="col-status"><span class="status-badge ${row.success ? 'status-badge-ok' : 'status-badge-fail'}">${row.success ? 'OK' : 'Fail'}</span></td>
      <td class="col-http">${row.httpStatus || '—'}</td>
      <td class="col-time">${row.durationMs}ms</td>
      <td class="col-action"><button type="button" class="btn btn-ghost btn-sm btn-detail">Details</button></td>
    `;
    tr.querySelector('.btn-detail').addEventListener('click', () => openResponseModal(row));
    tbody.appendChild(tr);
  }

  function refreshDashboard() {
    const total = runResults.length;
    const success = runResults.filter((r) => r.success).length;
    const failed = total - success;
    $('#statTotal').textContent = total;
    $('#statSuccess').textContent = success;
    $('#statFailed').textContent = failed;
    const pending = Math.max(0, total - success - failed);
    $('#statPending').textContent = String(pending);

    const chartSr = $('#chartSrSummary');
    if (chartSr) {
      chartSr.textContent = !total
        ? 'No results yet'
        : `${success} succeeded, ${failed} failed out of ${total} journeys`;
    }

    const exportBar = $('#exportBar');
    if (exportBar) {
      const showExport = total > 0;
      exportBar.classList.toggle('ui-hidden', !showExport);
      exportBar.setAttribute('aria-hidden', showExport ? 'false' : 'true');
    }
    const rowLabel = (n) => (n === 1 ? '1 row' : `${n} rows`);
    const countSuccess = $('#exportCountSuccess');
    const countFailed = $('#exportCountFailed');
    const countAll = $('#exportCountAll');
    if (countSuccess) countSuccess.textContent = rowLabel(success);
    if (countFailed) countFailed.textContent = rowLabel(failed);
    if (countAll) countAll.textContent = rowLabel(total);

    const setExportBtnState = (sel, enabled) => {
      const el = $(sel);
      if (el) el.disabled = !enabled;
    };
    setExportBtnState('#btnExportSuccessCsv', success > 0);
    setExportBtnState('#btnExportSuccessJson', success > 0);
    setExportBtnState('#btnExportFailedCsv', failed > 0);
    setExportBtnState('#btnExportFailedJson', failed > 0);
    setExportBtnState('#btnExportAllCsv', total > 0);

    if (typeof Chart !== 'undefined') {
      const ctx = document.getElementById('resultsChart');
      if (ctx) {
        if (chartInstance) chartInstance.destroy();
        chartInstance = new Chart(ctx, {
          type: 'doughnut',
          data: {
            labels: ['Success', 'Failed'],
            datasets: [
              {
                data: [success, failed],
                backgroundColor: ['#059669', '#dc2626'],
              },
            ],
          },
          options: {
            plugins: {
              legend: {
                position: 'bottom',
                labels: { color: '#64748b', font: { family: 'Inter' } },
              },
            },
          },
        });
      }
    }
  }

  const EXPORT_CSV_COLUMNS = ['section', 'title', 'ruleName', 'httpStatus', 'status', 'message'];

  function filterRunResults(kind) {
    if (kind === 'success') return runResults.filter((r) => r.success);
    if (kind === 'failed') return runResults.filter((r) => !r.success);
    return runResults.slice();
  }

  function exportResultsCsv(kind) {
    const rows = filterRunResults(kind);
    if (!rows.length) {
      setRunStatus(`No ${kind} rows to export`, 'warn');
      return;
    }
    const lines = [
      EXPORT_CSV_COLUMNS.join(','),
      ...rows.map((r) =>
        EXPORT_CSV_COLUMNS.map((h) => {
          const val = h === 'status' ? (r.success ? 'OK' : 'FAIL') : r[h];
          return `"${String(val ?? '').replace(/"/g, '""')}"`;
        }).join(',')
      ),
    ];
    downloadBlob(lines.join('\n'), `studmuffin-${kind}.csv`, 'text/csv');
    setRunStatus(`Exported ${rows.length} ${kind} row(s) as CSV`, 'success');
  }

  function exportResultsJson(kind) {
    const rows = filterRunResults(kind);
    if (!rows.length) {
      setRunStatus(`No ${kind} rows to export`, 'warn');
      return;
    }
    downloadBlob(JSON.stringify(rows, null, 2), `studmuffin-${kind}.json`, 'application/json');
    setRunStatus(`Exported ${rows.length} ${kind} row(s) as JSON`, 'success');
  }

  function downloadBlob(content, filename, type) {
    const blob = new Blob([content], { type });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  function normalizeExcelHeader(h) {
    return String(h ?? '')
      .trim()
      .toLowerCase()
      .replace(/\s+/g, ' ');
  }

  function detectExcelColumns(headers) {
    const colEvent = headers.findIndex(
      (h) => h === 'event' || (h.includes('event') && !h.includes('value') && !h.includes('payment'))
    );
    const colPayment = headers.findIndex(
      (h) =>
        h === 'payment method filter' ||
        h.includes('payment method') ||
        h === 'payment' ||
        (h.includes('payment') && !h.includes('event'))
    );
    let colContains = headers.findIndex(
      (h) =>
        h === 'contains' ||
        h.startsWith('contains ') ||
        (h.includes('contain') && !h.includes('payment') && !h.startsWith('content'))
    );
    if (colContains < 0) {
      colContains = headers.findIndex(
        (h) =>
          h === 'title' ||
          h === 'product title' ||
          h === 'product name' ||
          h === 'sku' ||
          (h.includes('product') && (h.includes('title') || h.includes('name')))
      );
    }
    return { colEvent, colContains, colPayment };
  }

  function findExcelHeaderRowIndex(rows) {
    let best = 0;
    let bestScore = -1;
    const maxScan = Math.min(8, rows.length);
    for (let r = 0; r < maxScan; r++) {
      const headers = (rows[r] || []).map(normalizeExcelHeader);
      const { colContains, colEvent, colPayment } = detectExcelColumns(headers);
      let score = 0;
      if (colContains >= 0) score += 3;
      if (colEvent >= 0) score += 1;
      if (colPayment >= 0) score += 1;
      if (score > bestScore) {
        bestScore = score;
        best = r;
      }
    }
    return best;
  }

  function splitCellTitles(raw) {
    return String(raw ?? '')
      .split(/\r?\n|[,;|]/)
      .map((t) => t.trim())
      .filter(Boolean);
  }

  function normalizePayment(raw) {
    const s = String(raw || '')
      .trim()
      .toLowerCase();
    if (!s) return '';
    if (s === 'paid' || s.includes('prepaid') || s.includes('pre-paid') || s === 'pp') return 'paid';
    if (s === 'pending' || s.includes('cod') || s.includes('cash on delivery')) return 'pending';
    return String(raw).trim();
  }

  function rowMatchesPreset(preset, eventRaw, paymentNorm) {
    const eventLower = String(eventRaw || '').trim().toLowerCase();
    const payOk = !paymentNorm || preset.payment === paymentNorm;
    if (!payOk) return false;
    if (preset.eventValue === 'buy') {
      return eventLower === 'buy' || /\bbuy\b/.test(eventLower);
    }
    if (preset.eventValue === 'shopify_order_status_out_for_delivery') {
      return (
        eventLower.includes('out for delivery') ||
        eventLower.includes('out_for_delivery') ||
        eventLower.includes('shopify order status out') ||
        eventLower.includes('ofd')
      );
    }
    if (preset.eventValue === 'shopify_order_status_delivered') {
      return (
        (eventLower.includes('delivered') || eventLower.includes('shopify order status del')) &&
        !eventLower.includes('out for')
      );
    }
    return false;
  }

  const BUNDLED_SAMPLE_XLSX = '/samples/Studd-Muffyn-Automation.xlsx';

  function parseWorkbookRows(rows) {
    if (!rows.length) return { titles: [], rows: [], parseHint: 'Sheet is empty' };

    const headerRowIndex = findExcelHeaderRowIndex(rows);
    const headers = (rows[headerRowIndex] || []).map(normalizeExcelHeader);
    const { colEvent, colContains, colPayment } = detectExcelColumns(headers);

    if (colContains < 0) {
      return {
        titles: [],
        rows: [],
        parseHint: `Could not find Contains / Product Title column. Headers: ${headers.filter(Boolean).join(', ') || '(none)'}`,
      };
    }

    const parsedRows = [];
    const allTitles = new Set();

    for (let i = headerRowIndex + 1; i < rows.length; i++) {
      const row = rows[i];
      if (!row || !row.some((c) => c !== '' && c != null)) continue;
      const event = colEvent >= 0 ? String(row[colEvent] ?? '').trim() : '';
      const payment = colPayment >= 0 ? String(row[colPayment] ?? '').trim() : '';
      const containsRaw = String(row[colContains] ?? '');
      const titles = splitCellTitles(containsRaw);
      titles.forEach((t) => allTitles.add(t));
      if (titles.length) parsedRows.push({ event, payment, titles });
    }

    const colNames = [
      colEvent >= 0 ? headers[colEvent] : null,
      colContains >= 0 ? headers[colContains] : null,
      colPayment >= 0 ? headers[colPayment] : null,
    ]
      .filter(Boolean)
      .join(', ');

    return {
      titles: Array.from(allTitles),
      rows: parsedRows,
      parseHint: colNames ? `Columns: ${colNames}` : '',
    };
  }

  function parseExcelFile(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = (e) => {
        try {
          const wb = XLSX.read(e.target.result, { type: 'array' });
          const sheet = wb.Sheets[wb.SheetNames[0]];
          const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' });
          resolve(parseWorkbookRows(rows));
        } catch (err) {
          reject(err);
        }
      };
      reader.onerror = () => reject(reader.error);
      reader.readAsArrayBuffer(file);
    });
  }

  async function loadBundledSampleExcel({ silent } = {}) {
    const res = await fetch(BUNDLED_SAMPLE_XLSX);
    if (!res.ok) throw new Error(`Sample not found (${res.status})`);
    const wb = XLSX.read(await res.arrayBuffer(), { type: 'array' });
    const sheet = wb.Sheets[wb.SheetNames[0]];
    const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' });
    const data = parseWorkbookRows(rows);
    applyExcelToSections(data);
    if (!silent) {
      setStatus(
        `Loaded Studd Muffyn sample — ${data.titles.length} titles (Prepaid Purchase Journey)`,
        'success'
      );
    }
    return data;
  }

  function applyExcelToSections(data) {
    productTitles = data.titles;
    const titlesBySection = {};
    visibleSectionPresets().forEach((p) => {
      titlesBySection[p.id] = new Set();
    });

    let anySectionRowMatch = false;
    data.rows.forEach((row) => {
      if (!row.titles.length) return;
      const paymentNorm = normalizePayment(row.payment);
      visibleSectionPresets().forEach((preset) => {
        if (rowMatchesPreset(preset, row.event, paymentNorm)) {
          anySectionRowMatch = true;
          row.titles.forEach((t) => titlesBySection[preset.id].add(t));
        }
      });
    });

    $$('.journey-section').forEach((sec) => {
      const id = sec.dataset.sectionId;
      const sectionSet = titlesBySection[id];
      const titles = anySectionRowMatch ? Array.from(sectionSet) : productTitles;
      renderTitleCheckboxes(sec, titles);
    });

    if (!productTitles.length) {
      $('#titleTotalLabel').textContent = 'No titles found';
      setStatus(
        data.parseHint ||
          'No titles in Excel — need Contains / Product Title column with product names.',
        'error'
      );
      updateAgentPanel();
      return;
    }

    const hint = data.parseHint ? ` (${data.parseHint})` : '';
    $('#titleTotalLabel').textContent = `${productTitles.length} unique titles loaded`;
    setStatus(`Loaded ${productTitles.length} product titles from Excel${hint}`, 'success');
    updateAgentPanel();
  }

  /** Lock all form fields while templates are fetching. */
  function setFormLocked(locked) {
    document.body.classList.toggle('is-template-loading', locked);

    const targets = $$(
      '#cookieInput, #orgToken, #xSecretToken, input[name="audienceType"], ' +
        '.journey-section input, .journey-section select, .journey-section textarea, ' +
        '.journey-section .ss-input, .btn-create, .btn-select-all, .btn-select-none'
    );

    targets.forEach((el) => {
      if (el.type === 'hidden') return;

      if (locked) {
        if (el.dataset.lockPrevReadonly === undefined) {
          el.dataset.lockPrevReadonly = el.readOnly ? '1' : '0';
          el.dataset.lockPrevDisabled = el.disabled ? '1' : '0';
        }
        if (el.tagName === 'BUTTON' || el.type === 'checkbox') {
          el.disabled = true;
        } else if (el.tagName === 'SELECT') {
          el.disabled = true;
        } else {
          el.readOnly = true;
          el.disabled = true;
        }
        return;
      }

      if (el.dataset.lockPrevReadonly !== undefined) {
        el.readOnly = el.dataset.lockPrevReadonly === '1';
        el.disabled = el.dataset.lockPrevDisabled === '1';
        delete el.dataset.lockPrevReadonly;
        delete el.dataset.lockPrevDisabled;
      }
    });

    if (!locked) refreshAllCreateButtons();
  }

  function setTemplateLoading(loading) {
    setFormLocked(loading);

    const overlay = $('#templateLoadingOverlay');
    const pill = $('#templateLoadStatus');
    const refreshBtn = $('#btnLoadTemplates');

    if (loading) {
      overlay?.classList.remove('ui-hidden');
      overlay?.setAttribute('aria-hidden', 'false');
      if (pill) {
        pill.className = 'fetch-status-pill is-loading';
        pill.textContent = 'Fetching…';
      }
      if (refreshBtn) {
        refreshBtn.classList.add('is-loading');
        refreshBtn.classList.remove('is-ready', 'has-templates');
        setFetchButtonLabel('loading');
      }
      setStatus('Loading WhatsApp templates — please wait…', 'info');
      const statusEl = $('#agentStatusText');
      if (statusEl) statusEl.textContent = 'Fetching templates…';
    } else {
      overlay?.classList.add('ui-hidden');
      overlay?.setAttribute('aria-hidden', 'true');
      if (refreshBtn) refreshBtn.classList.remove('is-loading');
    }

    $$('.template-select').forEach((sel) => {
      const api = getSearchableSelect(sel);
      if (loading) api.setLoading('Loading templates…');
      else {
        api.clearLoading();
        api.setDisabled(false);
      }
    });
    if (refreshBtn) {
      if (loading) refreshBtn.disabled = true;
      else updateFetchTemplateButton();
    }
    if (!loading) {
      updateAgentPanel();
      updateTemplateFetchUi();
    }
  }

  /** Template Search API — no Engage cookies; runs on page load. */
  async function loadGoTemplates({ silent } = {}) {
    const missing = getTemplateFetchMissing();
    if (missing.length) {
      if (!silent) setStatus(`Required: ${missing.join(' · ')}`, 'error');
      updateTemplateFetchUi();
      return;
    }

    const orgToken = ($('#orgToken') || {}).value?.trim();
    const secretToken = ($('#xSecretToken') || {}).value?.trim();

    setTemplateLoading(true);

    try {
      const apiRes = await fetchGoTemplateSearch({ orgToken, secretToken });
      if (!apiRes.ok) {
        const msg =
          (apiRes.data && (apiRes.data.message || apiRes.data.error)) ||
          `HTTP ${apiRes.status}`;
        throw new Error(msg);
      }
      const templates = normalizeTemplatesFromGoApi(apiRes.data);
      fillTemplateDropdowns(templates);
      const pill = $('#templateLoadStatus');
      if (pill) {
        pill.className = 'fetch-status-pill is-ok';
        pill.textContent = `${templates.length} templates loaded`;
      }
      setStatus(`Loaded ${templates.length} WhatsApp templates`, 'success');
    } catch (e) {
      const pill = $('#templateLoadStatus');
      if (pill) {
        pill.className = 'fetch-status-pill is-error';
        pill.textContent = 'Load failed';
      }
      setStatus('Template load failed: ' + e.message, 'error');
    } finally {
      setTemplateLoading(false);
    }
  }

  async function loadTemplates() {
    return loadGoTemplates({ silent: false });
  }

  /* Future: GET /whatsapp/templates (Engage cookies) — restore with templateApiMode "engage"
  async function loadTemplatesViaEngage() {
    const pageLimit = ($('#templatePageLimit') || {}).value || '100';
    setStatus('Loading WhatsApp templates…', 'info');
    setTemplateLoading(true);
    try {
      if (!getCookie()) {
        setStatus('Paste cookies before loading templates (Engage mode)', 'error');
        return;
      }
      const apiRes = await fetchEngage({
        method: 'GET',
        path: '/whatsapp/templates',
        query: { pageNum: '0', pageLimit },
      });
      if (!apiRes.ok) {
        const msg =
          (apiRes.data && (apiRes.data.message || apiRes.data.error)) ||
          `HTTP ${apiRes.status}`;
        throw new Error(msg);
      }
      const templates = normalizeTemplatesFromEngageApi(apiRes.data);
      fillTemplateDropdowns(templates);
      $('#templateLoadStatus').textContent = `${templates.length} templates loaded`;
      setStatus(`Loaded ${templates.length} templates (Engage)`, 'success');
    } catch (e) {
      setStatus('Template load failed: ' + e.message, 'error');
    } finally {
      setTemplateLoading(false);
    }
  }
  */

  function buildSectionCard(preset) {
    const section = document.createElement('article');
    section.className = 'journey-section card glass';
    section.dataset.sectionId = preset.id;
    section.dataset.sectionTitle = preset.title || '';

    const eventOptions = EVENT_OPTIONS.map(
      (o) =>
        `<option value="${o.value}" ${o.value === preset.eventValue ? 'selected' : ''}>${escapeHtml(o.label)}</option>`
    ).join('');

    const sectionNum = preset.id.replace(/\D/g, '') || '1';
    const hasHeaderText =
      (!preset.hideHeading && preset.title) || preset.subtitle || preset.hint;
    section.innerHTML = `
      ${
        hasHeaderText
          ? `<header class="section-header">
        <span class="section-badge">${escapeHtml(sectionNum)}</span>
        <div>
          ${
            !preset.hideHeading && preset.title
              ? `<h2 class="section-heading">${escapeHtml(preset.title)}</h2>`
              : ''
          }
          ${preset.subtitle ? `<p class="section-subtitle">${escapeHtml(preset.subtitle)}</p>` : ''}
          ${preset.hint ? `<p class="section-hint">${escapeHtml(preset.hint)}</p>` : ''}
        </div>
      </header>`
          : ''
      }
      <div class="section-grid">
        <label>Event
          <select class="event-select">${eventOptions}</select>
        </label>
        <label>Payment Status
          <select class="payment-select">
            ${PAYMENT_OPTIONS.map(
              (o) =>
                `<option value="${o.value}" ${preset.payment === o.value ? 'selected' : ''}>${escapeHtml(o.label)}</option>`
            ).join('')}
          </select>
        </label>
        <label>Delay (before WhatsApp)
          <span class="delay-row">
            <input type="number" class="delay-value" min="0" value="${preset.delayValue}" />
            <select class="delay-unit">
              <option value="seconds" ${preset.delayUnit === 'seconds' ? 'selected' : ''}>seconds</option>
              <option value="minutes" ${preset.delayUnit === 'minutes' ? 'selected' : ''}>minutes</option>
              <option value="hours" ${preset.delayUnit === 'hours' ? 'selected' : ''}>hours</option>
              <option value="days" ${preset.delayUnit === 'days' ? 'selected' : ''}>days</option>
            </select>
          </span>
        </label>
        <label>Rule name prefix
          <input type="text" class="rule-prefix" value="${escapeAttr(buildRulePrefix(preset.eventValue, preset.payment))}" />
        </label>
        <label class="field-span-2">WhatsApp template
          <select class="template-select"><option value="">Loading templates…</option></select>
        </label>
      </div>
      <div class="titles-block">
        <p class="titles-block-head">Product titles</p>
        <div class="titles-toolbar">
          <span class="title-count">0 titles</span>
          <button type="button" class="btn btn-sm btn-select-all">Select all</button>
          <button type="button" class="btn btn-sm btn-select-none">Clear</button>
        </div>
        <div class="title-list"></div>
      </div>
      <button type="button" class="btn btn-primary btn-create" disabled>Create journeys for selected titles</button>
    `;

    section.querySelector('.btn-create').addEventListener('click', () => createJourneysForSection(section));
    bindSectionValidation(section);
    section.querySelector('.btn-select-all').addEventListener('click', () => {
      $$('.title-list input[type=checkbox]', section).forEach((c) => (c.checked = true));
    });
    section.querySelector('.btn-select-none').addEventListener('click', () => {
      $$('.title-list input[type=checkbox]', section).forEach((c) => (c.checked = false));
    });

    attachSearchableSelect(section.querySelector('.template-select'));

    return section;
  }

  function init() {
    bindResponseModal();
    const mount = $('#sectionsMount');
    visibleSectionPresets().forEach((p) => mount.appendChild(buildSectionCard(p)));

    $('#excelInput').addEventListener('change', async (ev) => {
      const file = ev.target.files[0];
      if (!file) return;
      try {
        const data = await parseExcelFile(file);
        applyExcelToSections(data);
      } catch (e) {
        setStatus('Excel parse error: ' + e.message, 'error');
      }
    });

    $('#btnLoadSampleExcel').addEventListener('click', async () => {
      try {
        await loadBundledSampleExcel({ silent: false });
      } catch (e) {
        setStatus('Sample load failed: ' + e.message, 'error');
      }
    });

    $('#btnLoadTemplates').addEventListener('click', loadTemplates);
    /* Future: switch Template API mode (go vs engage GET)
    $('#templateApiMode').addEventListener('change', () => {
      toggleTemplateModeUi();
      if ($('#templateApiMode').value === 'go') loadGoTemplates({ silent: false });
      else loadTemplatesViaEngage();
    });
    */
    function onTemplateSetupInput() {
      updateTemplateFetchUi();
    }
    $('#orgToken').addEventListener('input', onTemplateSetupInput);
    $('#xSecretToken').addEventListener('input', onTemplateSetupInput);
    $('#cookieInput')?.addEventListener('input', () => {
      onTemplateSetupInput();
      refreshAllCreateButtons();
    });
    bindSetupUx();
    toggleTemplateModeUi();
    updateTemplateFetchUi();
    updateAgentPanel();
    $('#btnClearResults').addEventListener('click', () => {
      runResults = [];
      $('#resultsBody').innerHTML = '';
      showResultsEmptyRow();
      refreshDashboard();
      updateProgress(0, 0);
      setRunStatus('Results cleared — create journeys to start a new batch.', 'info');
    });
    $('#btnExportFailedCsv').addEventListener('click', () => exportResultsCsv('failed'));
    $('#btnExportFailedJson').addEventListener('click', () => exportResultsJson('failed'));
    $('#btnExportSuccessCsv').addEventListener('click', () => exportResultsCsv('success'));
    $('#btnExportSuccessJson').addEventListener('click', () => exportResultsJson('success'));
    $('#btnExportAllCsv').addEventListener('click', () => exportResultsCsv('all'));

    const hintEl = $('#engageBaseHint');
    if (hintEl) hintEl.textContent = `Journey API → ${getEngageBase()}/rest/v1/eventserver/rule`;

    const orgEl = $('#orgToken');
    if (orgEl && !orgEl.value.trim()) orgEl.value = DEFAULT_ORG_TOKEN;

    setSetupStatus('Loading graph template, templates & product titles…', 'info');
    loadActualCurlGraphTemplate()
      .then(() => {
        updateAgentPanel();
        return Promise.resolve();
      })
      .then(() => loadBundledSampleExcel({ silent: true }))
      .then((data) => {
        const n = data?.titles?.length || 0;
        refreshAllCreateButtons();
        setSetupStatus(
          `Ready — ${n} product titles loaded. Paste session cookies to unlock journeys.`,
          'info'
        );
      })
      .catch(() => {
        refreshAllCreateButtons();
        setSetupStatus('Setup almost ready — paste session cookies to unlock journeys.', 'info');
      });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
