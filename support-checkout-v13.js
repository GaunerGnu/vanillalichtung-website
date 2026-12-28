(() => {
  'use strict';

  const api = 'https://headless.tebex.io/api';
  const packages = {
    gruen: { id: '7661046', name: 'Förderer⁺' },
    orange: { id: '7903802', name: 'Förderer⁺ Orange' }
  };
  const paymentTypes = new Map([
    ['single', 'Einmalig für einen Monat'],
    ['subscription', 'Monatliches Abo']
  ]);
  const token = String(window.VL_TEBEX?.publicToken ?? '').trim();
  const form = document.getElementById('support-form');
  if (!form) return;

  const usernameInput = document.getElementById('minecraft-name');
  const submit = document.getElementById('support-submit');
  const status = document.getElementById('support-status');
  const summaryName = document.querySelector('.entwurf-bestellung-name');
  const summaryPrice = document.querySelector('.entwurf-bestellung-preis');
  const choices = Array.from(document.querySelectorAll('.entwurf-angebote [data-paket]'));
  const radios = Array.from(form.querySelectorAll('input[name="foerderer-paket"]'));
  let busy = false;

  function getOrder() {
    const data = new FormData(form);
    const key = data.get('foerderer-paket');
    const paymentType = data.get('foerderer-payment');
    return {
      key,
      offer: Object.hasOwn(packages, key) ? packages[key] : null,
      paymentType,
      term: paymentTypes.get(paymentType)
    };
  }

  function setStatus(message, type = 'info') {
    status.textContent = message;
    status.dataset.type = type;
  }

  function updateOrder() {
    const { key, offer, paymentType, term } = getOrder();
    const price = radios.find(radio => radio.checked)?.labels[0]?.querySelector('.entwurf-form-preis')?.textContent.trim();
    const suffix = paymentType === 'subscription' ? ' / Monat' : ' einmalig';
    summaryName.textContent = offer?.name ?? '';
    summaryPrice.textContent = price && term ? price + suffix : '';
    choices.forEach(button => {
      const selected = button.dataset.paket === key;
      button.setAttribute('aria-pressed', String(selected));
      button.firstChild.textContent = selected ? 'Ausgewählt ' : 'Auswählen ';
    });
    setStatus('');
  }

  function setBusy(value) {
    busy = value;
    submit.disabled = value;
    form.setAttribute('aria-busy', String(value));
    submit.querySelector('.button-label').textContent = value ? 'Checkout wird vorbereitet …' : 'Weiter zu Tebex';
  }

  async function post(url, body) {
    const response = await fetch(url, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(15000),
      body: JSON.stringify(body)
    });
    if (!response.ok) throw new Error('Tebex HTTP ' + response.status);
    const result = await response.json();
    return result?.data ?? result;
  }

  function checkoutLink(basket, expectedPackage, expectedType) {
    if (Array.isArray(basket?.packages)) {
      if (basket.packages.length !== 1) throw new Error('Unerwarteter Warenkorbinhalt');
      const [line] = basket.packages;
      const packageId = line.package_id ?? line.package?.id ?? line.id;
      const quantity = line.in_basket?.quantity ?? line.qty;
      const paymentType = typeof line.is_recurring === 'boolean'
        ? (line.is_recurring ? 'subscription' : 'single')
        : line.type;
      if (packageId != null && String(packageId) !== expectedPackage) throw new Error('Abweichendes Paket');
      if (paymentType != null && paymentType !== expectedType) throw new Error('Abweichende Zahlungsart');
      if (quantity != null && Number(quantity) !== 1) throw new Error('Abweichende Stückzahl');
    }
    const url = new URL(basket?.links?.checkout);
    const currentCheckout = url.origin === 'https://pay.tebex.io' && /^\/[A-Za-z0-9_-]+\/?$/.test(url.pathname);
    const documentedCheckout = url.origin === 'https://checkout.tebex.io' && url.pathname.startsWith('/checkout/');
    if (!currentCheckout && !documentedCheckout) {
      throw new Error('Unerwarteter Checkout-Link');
    }
    return url.href;
  }

  choices.forEach(button => {
    button.addEventListener('click', () => {
      if (busy) return;
      const selection = radios.find(radio => radio.value === button.dataset.paket);
      if (!selection) return;
      selection.checked = true;
      updateOrder();
      form.scrollIntoView({ block: 'center' });
      usernameInput.focus({ preventScroll: true });
    });
  });
  form.addEventListener('change', updateOrder);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (busy) return;

    const username = usernameInput.value.trim();
    const { offer, paymentType, term } = getOrder();
    if (!/^[A-Za-z0-9_]{3,16}$/.test(username)) {
      setStatus('Gib deinen Minecraft-Java-Namen mit 3 bis 16 Zeichen ein.', 'error');
      usernameInput.focus();
      return;
    }
    if (!offer || !term) {
      setStatus('Wähle ein Paket und eine Zahlungsart aus.', 'error');
      return;
    }
    if (document.documentElement.dataset.checkout !== 'live') {
      setStatus(`Lokale Vorschau · ${offer.name} · ${term}`, 'success');
      return;
    }
    if (!token || token.includes('HIER_')) {
      setStatus('Der Checkout ist gerade nicht verfügbar. Versuch es später erneut.', 'error');
      return;
    }

    setBusy(true);
    setStatus('Minecraft-Account wird bei Tebex geprüft …');
    try {
      const basket = await post(`${api}/accounts/${encodeURIComponent(token)}/baskets`, {
        username,
        complete_url: 'https://www.vanillalichtung.de/unterstuetzen-danke.html',
        cancel_url: 'https://www.vanillalichtung.de/unterstuetzen.html',
        complete_auto_redirect: true
      });
      if (!basket?.ident || !basket?.username_id) {
        setStatus('Tebex konnte den Minecraft-Namen nicht zuordnen. Prüfe deinen Java-Spielernamen.', 'error');
        setBusy(false);
        return;
      }

      setStatus('Das gewählte Paket wird vorbereitet …');
      const updated = await post(`${api}/baskets/${encodeURIComponent(basket.ident)}/packages`, {
        package_id: offer.id,
        quantity: 1,
        type: paymentType,
        variable_data: { username_id: String(basket.username_id) }
      });
      if (updated?.ident !== basket.ident) throw new Error('Abweichender Warenkorb');
      const link = checkoutLink(updated, offer.id, paymentType);
      setStatus('Weiterleitung zum Tebex-Checkout …', 'success');
      window.location.assign(link);
    } catch (error) {
      console.warn('Förderer-Checkout:', error.message);
      setBusy(false);
      setStatus('Der Checkout konnte nicht gestartet werden. Versuch es bitte erneut.', 'error');
    }
  });
  window.addEventListener('pageshow', event => { if (event.persisted) setBusy(false); });
  updateOrder();
  setBusy(false);
})();
