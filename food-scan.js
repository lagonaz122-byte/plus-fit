'use strict';

(() => {
  if (window.top !== window.self) return;

  const OFF_URL = 'https://world.openfoodfacts.org/api/v2/product/';
  const MAX_RESPONSE_BYTES = 512 * 1024;
  const MAX_AI_INGREDIENTS = 100;
  const FOOD_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.5-flash', 'gemini-2.5-flash-lite'];
  const FOOD_ENDPOINTS = [
    { name: 'Gemini API', models: 'https://generativelanguage.googleapis.com/v1beta/models/' },
    { name: 'Vertex AI Express', models: 'https://aiplatform.googleapis.com/v1/publishers/google/models/' },
  ];
  const barcodeFormats = new Map([
    ['ean_13', 'EAN_13'], ['ean_8', 'EAN_8'], ['upc_a', 'UPC_A'],
    ['upc_e', 'UPC_E'], ['itf', 'ITF'], ['code_128', 'CODE_128'],
  ]);
  const barcodeDialog = $('#barcode-dialog');
  const lookupForm = $('#barcode-lookup');
  const barcodeForm = $('#barcode-product');
  const barcodeStatus = $('#barcode-status');
  const startCameraButton = $('#start-barcode-camera');
  const video = $('#barcode-video');
  const photoDialog = $('#food-photo-dialog');
  const foodDialogTitle = $('#food-photo-title');
  const foodTextForm = $('#food-text-form');
  const editFoodTextButton = $('#edit-food-text');
  const photoStatus = $('#food-photo-status');
  const photoDetails = $('#food-photo-details');
  const photoForm = $('#food-photo-result');
  const photoReviewBody = $('.photo-review-body');
  const retryPhotoButton = $('#retry-food-photo');
  const photoIngredientList = $('#photo-ingredients');
  const photoIngredientTemplate = $('#photo-ingredient-template');
  const photoFile = $('#food-photo-file');
  const retryPhotoFile = $('#retry-food-photo-file');
  const keyForm = $('#gemini-key-form');
  const keyInput = $('#gemini-key');
  const keyToggle = $('#gemini-key-toggle');

  let cameraRun = null;
  let barcodeRequest = null;
  let foodRequest = null;
  let photoIngredients = [];
  let zxingBundle;
  let productCode = null;

  function submitForm(form, handler) {
    form.addEventListener('submit', event => {
      event.preventDefault();
      event.stopPropagation();
      formError(form);
      handler(event);
    });
  }

  function barcodeDigits(value) {
    const code = String(value).trim().replace(/[\s-]/g, '');
    return validBarcodeCode(code) ? code : '';
  }

  // Some readers return an EAN-13 representation of a UPC-A code.
  function barcodeStorageCode(code) {
    return code.length === 13 && code.startsWith('0') ? code.slice(1) : code;
  }

  function nutrient(value, maximum) {
    const amount = typeof value === 'string' ? numeric(value) : value;
    return numberIn(amount, 0, maximum) ? amount : null;
  }

  function foodName(value) {
    return typeof value === 'string' ? value.trim().slice(0, 80) : '';
  }

  async function readApiJson(response) {
    const tooLarge = () => new Error('Сервис вернул слишком большой ответ.');
    if (Number(response.headers.get('content-length')) > MAX_RESPONSE_BYTES) {
      if (response.body) void response.body.cancel().catch(() => {});
      throw tooLarge();
    }
    if (!response.body?.getReader) {
      const bytes = await response.arrayBuffer();
      if (bytes.byteLength > MAX_RESPONSE_BYTES) throw tooLarge();
      return JSON.parse(new TextDecoder().decode(bytes));
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let bytes = 0;
    let text = '';
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) return JSON.parse(text + decoder.decode());
        bytes += value.byteLength;
        if (bytes > MAX_RESPONSE_BYTES) {
          void reader.cancel().catch(() => {});
          throw tooLarge();
        }
        text += decoder.decode(value, { stream: true });
      }
    } finally {
      reader.releaseLock();
    }
  }

  async function fetchJson(url, options, timeout, controller) {
    if (controller.signal.aborted) throw new DOMException('Request cancelled', 'AbortError');
    const attempt = new AbortController();
    const cancel = () => attempt.abort();
    controller.signal.addEventListener('abort', cancel, { once: true });
    const timer = setTimeout(cancel, timeout);
    try {
      const response = await fetch(url, { ...options, signal: attempt.signal, credentials: 'omit',
        cache: 'no-store', redirect: 'error', referrerPolicy: 'no-referrer' });
      if (!response.ok) {
        const data = await readApiJson(response).catch(() => null);
        const message = typeof data?.error?.message === 'string' ? data.error.message.trim() : '';
        const error = new Error(message || response.statusText || 'Сервис вернул ошибку без описания.');
        error.status = response.status;
        throw error;
      }
      return await readApiJson(response);
    } finally {
      clearTimeout(timer);
      controller.signal.removeEventListener('abort', cancel);
    }
  }

  function stopTracks(stream) {
    if (stream) stream.getTracks().forEach(track => track.stop());
  }

  function stopCamera() {
    const run = cameraRun;
    cameraRun = null;
    clearTimeout(run?.timeout);
    stopTracks(run?.stream);
    video.pause();
    video.srcObject = null;
    $('#barcode-camera').hidden = true;
    startCameraButton.hidden = false;
  }

  function stopBarcodeRequest() {
    barcodeRequest?.abort();
    barcodeRequest = null;
  }

  function clearBarcode() {
    productCode = null;
    barcodeForm.reset();
    barcodeForm.hidden = true;
    $('#barcode-controls').hidden = false;
    $('#another-barcode').hidden = true;
    formError(barcodeForm);
  }

  function closeBarcode() {
    stopCamera();
    stopBarcodeRequest();
    clearBarcode();
    if (barcodeDialog.open) barcodeDialog.close();
  }

  async function nativeDetector() {
    try {
      if (!('BarcodeDetector' in window)) return null;
      const formats = [...barcodeFormats.keys()];
      const supported = typeof window.BarcodeDetector.getSupportedFormats === 'function'
        ? await window.BarcodeDetector.getSupportedFormats() : formats;
      const enabled = formats.filter(format => supported.includes(format));
      return enabled.length ? new window.BarcodeDetector({ formats: enabled }) : null;
    } catch {
      return null;
    }
  }

  function loadZxing() {
    if (window.ZXing?.MultiFormatReader) return Promise.resolve(window.ZXing);
    if (!zxingBundle) {
      // @zxing/library 0.23.0, Apache-2.0. See ./vendor/zxing.LICENSE.
      const script = document.createElement('script');
      script.src = './vendor/zxing.min.js';
      script.integrity = 'sha384-0ASr5PEWAMtTnWsn0PzKmioHVDA4+QqFiJr94io/0DCrGP6E1gRAmbO6O8y5WZW9';
      zxingBundle = new Promise((resolve, reject) => {
        script.onload = () => window.ZXing?.MultiFormatReader ? resolve(window.ZXing) : reject(new Error('ZXing'));
        script.onerror = () => reject(new Error('ZXing'));
        document.head.append(script);
      }).catch(error => {
        script.remove();
        zxingBundle = null;
        throw error;
      });
    }
    return zxingBundle;
  }

  async function decodeZxing(run) {
    if (!run.reader) {
      const lib = await loadZxing();
      if (cameraRun !== run) return '';
      const hints = new Map([[lib.DecodeHintType.POSSIBLE_FORMATS,
        [...barcodeFormats.values()].map(format => lib.BarcodeFormat[format])]]);
      hints.set(lib.DecodeHintType.TRY_HARDER, true);
      const canvas = document.createElement('canvas');
      const context = canvas.getContext('2d', { willReadFrequently: true });
      if (!context) throw new Error('Canvas');
      const reader = new lib.MultiFormatReader();
      reader.setHints(hints);
      run.reader = { lib, canvas, context, reader };
    }
    const { lib, canvas, context, reader } = run.reader;
    const scale = Math.min(1, 960 / Math.max(video.videoWidth, video.videoHeight));
    const width = Math.max(1, Math.round(video.videoWidth * scale));
    const height = Math.max(1, Math.round(video.videoHeight * scale));
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    context.drawImage(video, 0, 0, width, height);
    try {
      const bitmap = new lib.BinaryBitmap(new lib.HybridBinarizer(new lib.HTMLCanvasElementLuminanceSource(canvas)));
      return barcodeDigits(reader.decodeWithState(bitmap).getText());
    } catch (error) {
      if (error instanceof lib.NotFoundException || error instanceof lib.ChecksumException ||
          error instanceof lib.FormatException) return '';
      throw error;
    } finally {
      reader.reset();
    }
  }

  async function scanFrame(run) {
    if (cameraRun !== run || document.hidden) return;
    let code = '';
    if (video.readyState >= 2 && video.videoWidth && video.videoHeight) {
      if (run.detector) {
        try {
          const hits = await run.detector.detect(video);
          code = hits.map(hit => barcodeDigits(hit.rawValue)).find(Boolean) ?? '';
        } catch {
          run.detector = null;
        }
      }
      if (!code && !run.fallbackFailed && (!run.detector || ++run.frames % 10 === 0) && cameraRun === run) {
        try {
          code = await decodeZxing(run);
        } catch {
          if (cameraRun !== run) return;
          run.fallbackFailed = true;
        }
      }
    }
    if (cameraRun !== run || document.hidden) return;
    if (code) {
      void lookupBarcode(code);
    } else if (run.fallbackFailed && !run.detector) {
      stopCamera();
      barcodeStatus.textContent = 'Не удалось запустить распознавание. Введите цифры штрих-кода вручную.';
    } else {
      run.timeout = setTimeout(() => { void scanFrame(run); }, 160);
    }
  }

  async function startCamera() {
    if (!barcodeDialog.open || document.hidden) return;
    stopCamera();
    stopBarcodeRequest();
    clearBarcode();
    if (!navigator.mediaDevices?.getUserMedia) {
      barcodeStatus.textContent = 'Камера недоступна в этом браузере. Введите штрих-код вручную.';
      return;
    }

    const run = { stream: null, detector: null, reader: null, timeout: null, frames: 0, fallbackFailed: false };
    cameraRun = run;
    startCameraButton.hidden = true;
    barcodeStatus.textContent = 'Ожидаем доступ к камере…';

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      });
      if (cameraRun !== run || document.hidden || !barcodeDialog.open) {
        stopTracks(stream);
        return;
      }
      run.stream = stream;
      video.muted = true;
      video.srcObject = stream;
      $('#barcode-camera').hidden = false;
      await video.play();
      run.detector = await nativeDetector();
      if (cameraRun !== run || document.hidden) return;
      barcodeStatus.textContent = 'Поместите штрих-код в рамку.';
      void scanFrame(run);
    } catch {
      if (cameraRun !== run) return;
      stopCamera();
      barcodeStatus.textContent = 'Не удалось открыть камеру. Проверьте разрешение или введите штрих-код вручную.';
    }
  }

  function parseOff(payload, code) {
    if (Number(payload?.status) !== 1 || !payload.product) return null;
    const product = payload.product;
    return {
      name: foodName(product.product_name_ru) || foodName(product.product_name) || 'Продукт ' + code,
      calories: nutrient(product.nutriments?.['energy-kcal_100g'], 20000),
      protein: nutrient(product.nutriments?.proteins_100g, 1000),
    };
  }

  function barcodeNutrients() {
    const data = Object.fromEntries(new FormData(barcodeForm));
    return { name: foodName(data.name), calories: numeric(data.calories), protein: numeric(data.protein) };
  }

  function scalePortion(product, grams) {
    if (!validBarcodeProduct(product) || !numberIn(grams, .01, 100000)) return null;
    const food = { name: product.name, calories: Math.round(product.calories * grams / 100),
      protein: Math.round(product.protein * grams) / 100 };
    return validFood(food) ? food : null;
  }

  function updatePortion() {
    const grams = numeric(barcodeForm.elements.grams.value);
    const food = scalePortion(barcodeNutrients(), grams);
    $('#barcode-portion').textContent = food
      ? 'Порция ' + pretty(grams) + ' г · ' + pretty(food.calories) + ' ккал · ' + pretty(food.protein) + ' г белка'
      : '';
  }

  function showBarcodeProduct(code, product, message) {
    productCode = barcodeStorageCode(code);
    fillForm(barcodeForm, {
      name: product?.name ?? 'Продукт ' + code,
      calories: product?.calories ?? '',
      protein: product?.protein ?? '',
      grams: 100,
    });
    barcodeStatus.textContent = message;
    $('#barcode-controls').hidden = true;
    barcodeForm.hidden = false;
    $('#another-barcode').hidden = false;
    $('#save-barcode-product').hidden = validBarcodeProduct(product);
    updatePortion();
    barcodeForm.scrollIntoView({ block: 'nearest' });
  }

  async function lookupBarcode(value) {
    const code = barcodeDigits(value);
    if (!code) {
      formError(lookupForm, 'Введите от 6 до 14 цифр штрих-кода.');
      return;
    }
    stopCamera();
    stopBarcodeRequest();
    clearBarcode();
    formError(lookupForm);
    lookupForm.elements.code.value = code;
    const local = state.barcodeProducts[barcodeStorageCode(code)];
    if (local) {
      showBarcodeProduct(code, local, 'Найдена сохранённая карточка продукта.');
      return;
    }
    if (navigator.onLine === false) {
      showBarcodeProduct(code, null, 'Нет сети. Введите данные с упаковки, чтобы привязать их к штрих-коду.');
      return;
    }

    const request = new AbortController();
    barcodeRequest = request;
    barcodeStatus.textContent = 'Ищем продукт в Open Food Facts…';
    try {
      const data = await fetchJson(OFF_URL + code + '.json?fields=product_name,product_name_ru,nutriments',
        {}, 6000, request);
      if (barcodeRequest !== request || !barcodeDialog.open) return;
      const product = parseOff(data, code);
      const message = !product ? 'Продукт не найден. Введите данные с упаковки.'
        : validBarcodeProduct(product) ? 'Продукт найден в Open Food Facts.'
          : 'В карточке отсутствуют некоторые значения. Уточните их по упаковке.';
      showBarcodeProduct(code, product, message);
    } catch (error) {
      if (barcodeRequest !== request || !barcodeDialog.open) return;
      const message = error.status === 404 ? 'Продукт не найден. Введите данные с упаковки.'
        : 'База не ответила. Введите данные с упаковки или повторите поиск.';
      showBarcodeProduct(code, null, message);
    } finally {
      if (barcodeRequest === request) barcodeRequest = null;
    }
  }

  function saveBarcodeProduct(action) {
    const product = barcodeNutrients();
    if (!productCode || !validBarcodeProduct(product)) {
      formError(barcodeForm, 'Введите название, калории и белок на 100 г.');
      return;
    }
    const link = { code: productCode, product };
    if (action === 'link') {
      if (commit(latest => ({ ...latest, barcodeProducts: { ...latest.barcodeProducts, [link.code]: product } }))) {
        $('#save-barcode-product').hidden = true;
        barcodeStatus.textContent = 'Продукт привязан к штрих-коду на этом устройстве.';
      }
      return;
    }
    const food = scalePortion(product, numeric(barcodeForm.elements.grams.value));
    if (!food) {
      formError(barcodeForm, 'Проверьте массу порции и рассчитанные значения.');
      return;
    }
    if (action === 'preset') {
      if (!storeFood('presets', food, link)) return;
      renderPresets();
      toast('Порция сохранена в пресеты');
    } else if (!addNutrition(food.calories, food.protein, food.name, link)) {
      return;
    }
    closeBarcode();
  }

  function openBarcode() {
    if (barcodeDialog.open) return;
    lookupForm.reset();
    formError(lookupForm);
    clearBarcode();
    barcodeDialog.showModal();
    void startCamera();
  }

  function readKey() {
    try { return (localStorage.getItem(GEMINI_KEY_STORAGE) ?? '').trim(); }
    catch { return ''; }
  }

  function hideKey() {
    keyInput.type = 'password';
    keyToggle.textContent = 'Показать';
  }

  function refreshKey() {
    keyInput.value = readKey();
    hideKey();
  }

  function saveKey() {
    const key = keyInput.value.trim();
    const status = $('#gemini-key-status');
    try {
      if (key) localStorage.setItem(GEMINI_KEY_STORAGE, key);
      else localStorage.removeItem(GEMINI_KEY_STORAGE);
      keyInput.value = key;
      hideKey();
      status.textContent = key ? 'Ключ сохранён на этом устройстве.' : 'Ключ удалён с этого устройства.';
    } catch {
      status.textContent = 'Не удалось сохранить ключ. Проверьте настройки хранилища браузера.';
    }
  }

  function choosePhoto() {
    if (readKey()) {
      const picker = photoDialog.open ? retryPhotoFile : photoFile;
      picker.click();
      return;
    }
    showMissingFoodKey('photo');
  }

  function prepareFoodDialog(source, status) {
    foodDialogTitle.textContent = source === 'photo' ? 'Фото еды' : 'Описать текстом';
    photoForm.reset();
    photoForm.hidden = true;
    foodTextForm.hidden = true;
    photoDetails.textContent = '';
    photoDetails.hidden = true;
    formError(photoForm);
    retryPhotoButton.hidden = true;
    photoForm.before(retryPhotoButton);
    editFoodTextButton.hidden = true;
    $('#food-photo-settings').hidden = true;
    photoStatus.textContent = status;
    if (!photoDialog.open) photoDialog.showModal();
  }

  function showMissingFoodKey(source) {
    prepareFoodDialog(source, 'Добавьте бесплатный API-ключ Gemini в настройках профиля.');
    $('#food-photo-settings').hidden = false;
  }

  function openFoodText(reset) {
    if (!readKey()) return showMissingFoodKey('text');
    if (reset) foodTextForm.reset();
    prepareFoodDialog('text', '');
    formError(foodTextForm);
    foodTextForm.hidden = false;
    foodTextForm.elements.description.focus();
  }

  function parseGemini(response) {
    const parts = response?.candidates?.[0]?.content?.parts;
    if (!Array.isArray(parts)) throw new Error('Сервис вернул пустой результат.');
    const text = parts.filter(part => !part?.thought && typeof part?.text === 'string')
      .map(part => part.text).join('').trim();
    const fenced = /^(`{3,}|~{3,})(?:json)?\s*([\s\S]*?)\s*\1$/i.exec(text);
    const inline = /^`([\s\S]+)`$/.exec(text);
    const data = JSON.parse(fenced?.[2] ?? inline?.[1] ?? text);
    const name = foodName(data?.name);
    if (!validFoodName(name)) throw new Error('В ответе отсутствует название блюда.');
    if (Array.isArray(data.items)) {
      if (data.items.length > MAX_AI_INGREDIENTS) throw new Error('Оценка содержит слишком много ингредиентов.');
      const items = data.items.map(item => {
        const ingredientName = foodName(item?.name);
        if (!validFoodName(ingredientName) || !numberIn(item.grams, 0, 100000) ||
            !numberIn(item.kcalPer100g, 0, 20000) || !numberIn(item.proteinPer100g, 0, 1000)) {
          throw new Error('В ответе отсутствуют корректные данные об ингредиентах.');
        }
        return { name: ingredientName, grams: item.grams, kcalPer100g: item.kcalPer100g, proteinPer100g: item.proteinPer100g };
      });
      return { name, items, details: '' };
    }
    if (!numberIn(data.calories, 0, 20000) || !numberIn(data.protein, 0, 1000)) {
      throw new Error('В ответе отсутствует корректная оценка калорий или белка.');
    }
    const details = typeof data.details === 'string' ? data.details.trim().slice(0, 400) : '';
    return { name,
      items: [{ name, grams: 100, kcalPer100g: data.calories, proteinPer100g: data.protein }],
      details: [details, 'Для общей оценки исходная порция условно обозначена как 100 г.'].filter(Boolean).join(' '),
    };
  }

  function ingredientNumber(value, maximum = 100000) {
    return nutrient(value, maximum) ?? 0;
  }

  function ingredientNutrition(item) {
    const portions = ingredientNumber(item.grams) / 100;
    return { calories: portions * ingredientNumber(item.kcalPer100g, 20000),
      protein: portions * ingredientNumber(item.proteinPer100g, 1000) };
  }

  function updateIngredientRow(row, item) {
    const name = foodName(item.name) || 'Новый продукт';
    const { calories, protein } = ingredientNutrition(item);
    row.querySelector('.photo-ingredient-name').textContent = name;
    row.querySelector('.photo-ingredient-macros').textContent = pretty(calories) + ' ккал · ' + pretty(protein) + ' г белка';
    row.querySelector('[data-ingredient-field="grams"]').setAttribute('aria-label', 'Вес в граммах · ' + name);
    row.querySelector('[data-ingredient-action="less"]').setAttribute('aria-label', 'Уменьшить вес на 25 г · ' + name);
    row.querySelector('[data-ingredient-action="more"]').setAttribute('aria-label', 'Увеличить вес на 25 г · ' + name);
    row.querySelector('[data-ingredient-action="remove"]').setAttribute('aria-label', 'Удалить · ' + name);
  }

  function recalculatePhotoTotals() {
    const totals = photoIngredients.reduce((sum, item) => {
      const { calories, protein } = ingredientNutrition(item);
      return { calories: sum.calories + calories, protein: sum.protein + protein };
    }, { calories: 0, protein: 0 });
    photoForm.elements.calories.value = Math.round(totals.calories);
    photoForm.elements.protein.value = Math.round(totals.protein);
    formError(photoForm);
  }

  function renderPhotoIngredients() {
    const scroll = photoIngredientList.scrollTop;
    const rows = photoIngredients.map((item, index) => {
      const row = photoIngredientTemplate.content.firstElementChild.cloneNode(true);
      row.dataset.ingredientIndex = index;
      row.querySelector('.photo-ingredient-custom').hidden = !item.custom;
      row.querySelector('.photo-ingredient-name').hidden = !!item.custom;
      for (const field of row.querySelectorAll('[data-ingredient-field]')) {
        field.value = item[field.dataset.ingredientField];
      }
      updateIngredientRow(row, item);
      return row;
    });
    photoIngredientList.replaceChildren(...rows);
    photoIngredientList.hidden = !rows.length;
    photoIngredientList.scrollTop = scroll;
    recalculatePhotoTotals();
  }

  function editPhotoIngredient(event) {
    const field = event.target.dataset.ingredientField;
    const row = event.target.closest('[data-ingredient-index]');
    const item = row && photoIngredients[Number(row.dataset.ingredientIndex)];
    if (!field || !item || !Object.hasOwn(item, field)) return;
    item[field] = event.target.value;
    updateIngredientRow(row, item);
    if (field !== 'name') recalculatePhotoTotals();
  }

  function changePhotoIngredient(event) {
    const button = event.target.closest('[data-ingredient-action]');
    if (!button) return;
    const row = button.closest('[data-ingredient-index]');
    const index = Number(row.dataset.ingredientIndex);
    const item = photoIngredients[index];
    if (!item) return;
    if (button.dataset.ingredientAction === 'remove') {
      photoIngredients.splice(index, 1);
      renderPhotoIngredients();
      const remaining = photoIngredientList.children[Math.min(index, photoIngredients.length - 1)];
      const focus = remaining?.querySelector('[data-ingredient-action="remove"]') ?? $('#photo-ingredient-add');
      focus.focus();
      return;
    }
    const delta = button.dataset.ingredientAction === 'more' ? 25 : -25;
    item.grams = Math.max(0, Math.min(100000, ingredientNumber(item.grams) + delta));
    row.querySelector('[data-ingredient-field="grams"]').value = item.grams;
    updateIngredientRow(row, item);
    recalculatePhotoTotals();
  }

  function geminiError(error, key) {
    const message = String(error.message || '')
      .replaceAll(encodeURIComponent(key), '[ключ скрыт]')
      .replaceAll(key, '[ключ скрыт]').slice(0, 350);
    if (error.status) return 'Ошибка ' + error.status + ': ' + message;
    if (error.name === 'AbortError') return 'Истекло время ожидания ответа.';
    if (error.name === 'SyntaxError') return 'Сервис вернул некорректный JSON.';
    if (error.name === 'TypeError') return 'Нет ответа от API. Проверьте сеть и доступность сервиса.';
    return message || 'Сервис вернул ошибку без описания.';
  }

  async function requestFoodEstimate(source, data, key, controller) {
    const apiKey = key.trim();
    const instructions = source === 'photo' ? [
      'Визуально оцени размер всей видимой съедобной порции на тарелке. Используй тарелку и знакомые предметы как ориентиры, учитывая ракурс и толщину слоя.',
      'Выдели отдельные видимые ингредиенты. Оцени вес каждого ингредиента в граммах для показанной порции, а также его калорийность в ккал и белок в граммах на 100 г в готовом виде.',
      'Не включай посуду и несъедобные части. Не учитывай составные продукты и их ингредиенты дважды.',
    ] : [
      'Оцени еду по описанию пользователя. Раздели блюдо на отдельные ингредиенты и сохрани явно указанные количества.',
      'Если количество не указано, оцени вес обычной порции. Учитывай, указан ли вес сырого или готового продукта.',
      'Оцени калорийность и белок на 100 г для каждого ингредиента. Не учитывай ингредиенты дважды.',
    ];
    const parts = source === 'photo'
      ? [{ text: 'Оцени порцию на этом фото.' }, { inlineData: { mimeType: 'image/jpeg', data } }]
      : [{ text: data }];
    const options = {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: [
          ...instructions,
          'Верни только JSON: {"name":"Общее название блюда на русском","items":[{"name":"Название ингредиента","grams":число,"kcalPer100g":число,"proteinPer100g":число}]}.',
          'Не добавляй Markdown или текст за пределами JSON.',
        ].join(' ') }] },
        contents: [{ role: 'user', parts }],
        generationConfig: { responseMimeType: 'application/json' },
      }),
    };
    const errors = [];
    for (const endpoint of FOOD_ENDPOINTS) {
      for (const model of FOOD_MODELS) {
        try {
          const response = await fetchJson(endpoint.models + model + ':generateContent', options, 35000, controller);
          return parseGemini(response);
        } catch (error) {
          if (controller.signal.aborted) throw error;
          errors.push(endpoint.name + ' · ' + model + ' · ' + geminiError(error, apiKey));
          if (error.status !== 404) break;
        }
      }
    }
    throw new Error(errors.join('\n'));
  }

  async function analyzeFood(source, input) {
    const key = readKey();
    if (!key) return showMissingFoodKey(source);

    foodRequest?.abort();
    const request = new AbortController();
    foodRequest = request;
    const estimating = 'Gemini оценивает порцию…';
    prepareFoodDialog(source, source === 'photo' ? 'Обработка фото...' : estimating);
    try {
      let data = input;
      if (source === 'photo') {
        try {
          const image = await loadImageElement(input);
          if (foodRequest !== request || !photoDialog.open) return;
          data = encodeImageJpeg(image, 800, .7, '#fff').slice(JPEG_DATA_PREFIX.length);
        } catch (error) {
          if (error instanceof RangeError) throw error;
          throw new Error('Не удалось открыть фото. Попробуйте другое изображение, например JPEG или PNG.');
        }
        photoStatus.textContent = estimating;
      }
      const food = await requestFoodEstimate(source, data, key, request);
      if (foodRequest !== request || !photoDialog.open) return;
      photoForm.elements.name.value = food.name;
      photoIngredients = food.items;
      renderPhotoIngredients();
      photoDetails.textContent = food.details;
      photoDetails.hidden = !food.details;
      photoStatus.textContent = 'Проверьте порции перед записью.';
      if (source === 'photo') photoReviewBody.append(retryPhotoButton);
      editFoodTextButton.hidden = source !== 'text';
      photoForm.hidden = false;
    } catch (error) {
      if (foodRequest !== request || !photoDialog.open) return;
      photoStatus.textContent = error.message;
      foodTextForm.hidden = source !== 'text';
    } finally {
      if (foodRequest === request) {
        foodRequest = null;
        retryPhotoButton.hidden = source !== 'photo';
      }
    }
  }

  function closePhoto() {
    foodRequest?.abort();
    foodRequest = null;
    photoIngredients = [];
    if (photoDialog.open) photoDialog.close();
  }

  refreshKey();
  submitForm(keyForm, saveKey);
  keyToggle.addEventListener('click', () => {
    const showKey = keyInput.type === 'password';
    keyInput.type = showKey ? 'text' : 'password';
    keyToggle.textContent = showKey ? 'Скрыть' : 'Показать';
  });
  window.addEventListener('storage', event => {
    if (event.key === GEMINI_KEY_STORAGE || event.key === null) refreshKey();
  });

  $('#open-barcode').addEventListener('click', openBarcode);
  $('#close-barcode').addEventListener('click', closeBarcode);
  barcodeDialog.addEventListener('cancel', closeBarcode);
  barcodeDialog.addEventListener('close', () => {
    if (!barcodeDialog.open) closeBarcode();
  });
  startCameraButton.addEventListener('click', () => { void startCamera(); });
  $('#another-barcode').addEventListener('click', () => {
    clearBarcode();
    lookupForm.reset();
    formError(lookupForm);
    barcodeStatus.textContent = 'Включите камеру или введите штрих-код вручную.';
    lookupForm.elements.code.focus();
  });
  submitForm(lookupForm, () => { void lookupBarcode(lookupForm.elements.code.value); });
  submitForm(barcodeForm, event => saveBarcodeProduct(event.submitter?.value ?? 'diary'));
  barcodeForm.addEventListener('input', updatePortion);

  $('#open-food-photo').addEventListener('click', choosePhoto);
  $('#open-food-text').addEventListener('click', () => openFoodText(true));
  editFoodTextButton.addEventListener('click', () => openFoodText(false));
  retryPhotoButton.addEventListener('click', choosePhoto);
  $('#close-food-photo').addEventListener('click', closePhoto);
  photoDialog.addEventListener('cancel', closePhoto);
  photoDialog.addEventListener('close', () => {
    if (!photoDialog.open) closePhoto();
  });
  $('#food-photo-settings').addEventListener('click', () => {
    closePhoto();
    show('profile', true);
    keyInput.focus();
  });
  bindImagePicker(photoFile, file => analyzeFood('photo', file));
  bindImagePicker(retryPhotoFile, file => analyzeFood('photo', file));
  submitForm(foodTextForm, () => {
    const description = foodTextForm.elements.description.value.trim();
    if (!description || description.length > 1000) {
      formError(foodTextForm, 'Введите описание еды длиной до 1 000 символов.');
      return;
    }
    void analyzeFood('text', description);
  });
  photoIngredientList.addEventListener('input', editPhotoIngredient);
  photoIngredientList.addEventListener('click', changePhotoIngredient);
  $('#photo-ingredient-add').addEventListener('click', () => {
    photoIngredients.push({ name: '', grams: 100, kcalPer100g: 150, proteinPer100g: 0, custom: true });
    renderPhotoIngredients();
    photoIngredientList.lastElementChild.querySelector('[data-ingredient-field="name"]').focus();
  });
  submitForm(photoForm, event => {
    const fields = Object.fromEntries(new FormData(photoForm));
    const food = { name: foodName(fields.name), calories: numeric(fields.calories), protein: numeric(fields.protein) };
    if (!validFoodName(food.name) || !validFood(food)) {
      formError(photoForm, 'Проверьте название, калории и белок.');
      return;
    }
    if (event.submitter?.value === 'preset') {
      if (!storeFood('presets', food)) return;
      renderPresets();
      toast('Порция сохранена в пресеты');
      closePhoto();
    } else if (addNutrition(food.calories, food.protein, food.name)) {
      closePhoto();
    }
  });

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) return;
    hideKey();
    if (!cameraRun) return;
    stopCamera();
    barcodeStatus.textContent = 'Камера остановлена. Включите её снова или введите цифры.';
  });
  window.addEventListener('pagehide', () => {
    stopCamera();
    stopBarcodeRequest();
    foodRequest?.abort();
    foodRequest = null;
    hideKey();
  });
})();
