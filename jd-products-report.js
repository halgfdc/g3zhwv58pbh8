/* Quantumult X JD product response collector: fixed-bank v2 protocol. */
(function (root) {
  'use strict';

  var PREF_KEY = 'com.bolon.jd.qx.report-state.v1';
  var CONTROL_KEY = PREF_KEY + '.control.v2';
  var SLOT_PREFIX = PREF_KEY + '.slot.';
  var BANK_COUNT = 4;
  var SLOT_COUNT = 256;
  var MAX_SLOT_VALUE_BYTES = 4096;
  var MAX_CHUNKS = 64;
  var CLOSE_GRACE_MS = 2000;
  var SCRIPT_VERSION = '2.0.0';
  var MAX_DEPTH = 12;
  var MAX_NODES = 30000;
  var ID_KEYS = ['skuId', 'wareId', 'wareid', 'sku', 'itemId'];
  var NAME_KEYS = ['wname', 'wareName', 'skuName', 'wareTitle', 'title'];
  var SPEC_KEYS = ['shortTitle', 'subtitle', 'subTitle', 'spec', 'propsText'];
  var SHOP_KEYS = ['shopName', 'goodShopName', 'venderName', 'vendorName'];
  var IMAGE_KEYS = ['imageurl', 'imageUrl', 'imgUrl', 'imagePath', 'mainImg'];
  var PAGE_KEYS = ['pageNum', 'page', 'pageIdx', 'pageIndex', 'currentPage'];
  var PRODUCT_CONTAINERS = /^(?:wareInfo|wareList|productList|products|skuList|items|itemList|dataList|searchResult|cards)$/i;
  var SENSITIVE_FAMILY = /(?:account|user|member|profile|buyer|recipient|contact|phone|email|invoice|payment|order|coupon|address|logistics|location|device|cookie|token|session|metadata|analytics|tracking|trace|advert|promotion|marketing)/i;
  var PRODUCT_ENTITY = /^(?:product|ware|sku|goods?|item|recommend(?:ation)?|searchItem)$/i;
  var NON_PRODUCT_ENTITY_FAMILY = /(?:account|user|member|profile|buyer|recipient|contact|phone|email|invoice|payment|order|coupon|address|logistics|location|device|cookie|token|session|metadata|analytics|tracking|trace|advert|promotion|marketing)/i;
  var NESTED_PRODUCT_INFO = /^(?:shop|shopInfo|goodShop|vendor|vender|image|imageInfo|wareImage|picture|priceInfo)$/i;
  var CONTROL_KEYS = ['version', 'phase', 'generation', 'roundId', 'bank', 'operationId', 'startedAt', 'closingAt', 'committedAt', 'commitId'];
  var EVENT_KEYS = ['version', 'generation', 'roundId', 'bank', 'captureId', 'observedAt', 'sessionIndex', 'payloadFingerprint', 'nonce', 'chunkIndex', 'chunkCount', 'pageNum', 'source', 'products'];
  var EVENT_PRODUCT_KEYS = ['id', 'name', 'spec', 'priceFen', 'shopName', 'imageUrl', 'source'];
  var ACTIVE_PRODUCT_KEYS = EVENT_PRODUCT_KEYS.concat(['seenAt']);
  var ACTIVE_KEYS = ['generation', 'roundId', 'bank', 'startedAt', 'updatedAt', 'responseCount', 'pages', 'order', 'products'];
  var HISTORY_KEYS = ['id', 'name', 'spec', 'shopName', 'imageUrl', 'source', 'firstPriceFen', 'previousValidPriceFen', 'lastValidPriceFen', 'lastObservedPriceFen', 'lowestPriceFen', 'highestPriceFen', 'firstSeenAt', 'lastSeenAt', 'observationCount', 'lastPriceChange', 'lastDeltaFen', 'lastRoundId'];
  var SUMMARY_KEYS = ['total', 'firstObserved', 'priceDown', 'priceUp', 'priceSame', 'priceUnknown', 'historyCount'];
  var LAST_FINISHED_KEYS = ['generation', 'roundId', 'bank', 'commitId', 'startedAt', 'updatedAt', 'finishedAt', 'responseCount', 'pages', 'order', 'comparisons', 'summary'];
  var HEALTH_KEYS = ['lastWriteAt', 'lastWriteOk', 'stateBytes', 'lastError', 'scriptVersion'];
  var STATE_KEYS = ['version', 'generation', 'roundId', 'bank', 'active', 'history', 'lastFinished', 'health'];

  function own(object, key) {
    return Boolean(object && Object.prototype.hasOwnProperty.call(object, key));
  }

  function exactKeys(object, keys) {
    if (!object || typeof object !== 'object' || Array.isArray(object)) return false;
    var actual = Object.keys(object).sort();
    var expected = keys.slice().sort();
    if (actual.length !== expected.length) return false;
    for (var i = 0; i < expected.length; i += 1) if (actual[i] !== expected[i]) return false;
    return true;
  }

  function finiteInteger(value, minimum, maximum) {
    var number = Number(value);
    return isFinite(number) && Math.floor(number) === number && number >= minimum && number <= maximum;
  }

  function normalizeText(value, maxLength) {
    var text = String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
    var limit = Number(maxLength || 0);
    return limit > 0 && text.length > limit ? text.slice(0, limit) : text;
  }

  function firstValue(object, keys) {
    if (!object || typeof object !== 'object') return '';
    for (var i = 0; i < keys.length; i += 1) {
      if (object[keys[i]] != null && object[keys[i]] !== '') return object[keys[i]];
    }
    return '';
  }

  function isSensitiveName(name) {
    return SENSITIVE_FAMILY.test(String(name || ''));
  }

  function findNestedText(value, keys, depth) {
    depth = Number(depth || 0);
    if (depth > 2 || !value || typeof value !== 'object' || Array.isArray(value)) return '';
    var direct = firstValue(value, keys);
    if (direct && typeof direct !== 'object') return normalizeText(direct);
    var names = Object.keys(value);
    for (var i = 0; i < names.length; i += 1) {
      if (isSensitiveName(names[i]) || !NESTED_PRODUCT_INFO.test(names[i])) continue;
      var child = value[names[i]];
      if (!child || typeof child !== 'object') continue;
      var nested = findNestedText(child, keys, depth + 1);
      if (nested) return nested;
    }
    return '';
  }

  function parsePriceFen(value, depth) {
    depth = Number(depth || 0);
    if (depth > 4 || value == null || value === '') return 0;
    if (typeof value === 'number' || typeof value === 'string') {
      var text = String(value).replace(/[,，￥¥\s]/g, '');
      var match = text.match(/-?\d+(?:\.\d+)?/);
      if (!match) return 0;
      var number = Number(match[0]);
      return isFinite(number) && number > 0 ? Math.round(number * 100) : 0;
    }
    if (Array.isArray(value)) {
      for (var i = 0; i < value.length; i += 1) {
        var listPrice = parsePriceFen(value[i], depth + 1);
        if (listPrice) return listPrice;
      }
      return 0;
    }
    if (typeof value === 'object') {
      var priority = ['p', 'price', 'jdPrice', 'salePrice', 'currentPrice', 'promotionPrice', 'lowestPrice', 'value'];
      for (var j = 0; j < priority.length; j += 1) {
        if (!own(value, priority[j])) continue;
        var preferred = parsePriceFen(value[priority[j]], depth + 1);
        if (preferred) return preferred;
      }
    }
    return 0;
  }

  function strictFloorPriceFen(value, depth) {
    depth = Number(depth || 0);
    if (depth > 2 || value == null || value === '') return 0;
    if (typeof value === 'number') {
      if (!isFinite(value) || value <= 0) return 0;
      var scaled = value * 100;
      var tolerance = Math.max(1e-7, (Number.EPSILON || 2.220446049250313e-16) * Math.abs(scaled) * 2);
      return scaled <= 999999999999 && Math.abs(scaled - Math.round(scaled)) <= tolerance ? Math.round(scaled) : 0;
    }
    if (typeof value === 'string') {
      var text = String(value).trim();
      if (!/^[￥¥]?\s*(?:\d{1,3}(?:[,，]\d{3})+|\d+)(?:\.\d{1,2})?$/.test(text)) return 0;
      var number = Number(text.replace(/[￥¥,，\s]/g, ''));
      var fen = number * 100;
      return isFinite(fen) && fen > 0 && fen <= 999999999999 ? Math.round(fen) : 0;
    }
    if (typeof value === 'object' && !Array.isArray(value)) {
      var keys = ['value', 'p', 'price', 'jdPrice'];
      for (var i = 0; i < keys.length; i += 1) {
        if (!own(value, keys[i])) continue;
        var nested = strictFloorPriceFen(value[keys[i]], depth + 1);
        if (nested) return nested;
      }
    }
    return 0;
  }

  function productPrice(item) {
    if (own(item, 'priceFen')) {
      var fen = Number(item.priceFen);
      if (isFinite(fen) && fen > 0) return Math.round(fen);
    }
    var keys = ['jdPrice', 'price', 'salePrice', 'currentPrice', 'promotionPrice', 'lowestPrice', 'priceInfo'];
    for (var i = 0; i < keys.length; i += 1) {
      if (!own(item, keys[i])) continue;
      var price = parsePriceFen(item[keys[i]], 0);
      if (price) return price;
    }
    return 0;
  }

  function normalizeImage(value) {
    var image = normalizeText(value, 1000);
    if (!image) return '';
    if (image.indexOf('//') === 0) image = 'https:' + image;
    if (image.indexOf('jfs/') === 0) image = 'https://img10.360buyimg.com/n1/' + image;
    if (!/^https:\/\//i.test(image)) return '';
    var match = image.match(/^https:\/\/([^/?#]+)([^?#]*)/i);
    if (!match || String(match[1]).indexOf('@') >= 0) return '';
    var hostname = String(match[1]).toLowerCase().split(':')[0];
    var approved = hostname === '360buyimg.com' || hostname.slice(-14) === '.360buyimg.com' || hostname === 'jd.com' || hostname.slice(-7) === '.jd.com';
    if (!approved) return '';
    return 'https://' + match[1] + String(match[2] || '');
  }

  function productFromObject(item, allowNameless) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
    var entityType = normalizeText(firstValue(item, ['entityType', 'itemType', 'dataType', 'cardType', 'type']), 48);
    if (entityType && NON_PRODUCT_ENTITY_FAMILY.test(entityType)) return null;
    var id = normalizeText(firstValue(item, ID_KEYS), 24);
    var name = normalizeText(firstValue(item, NAME_KEYS), 300);
    if (!/^\d{5,24}$/.test(id) || (!name && !allowNameless)) return null;
    var strongIdentity = own(item, 'wareId') || own(item, 'wareid') || own(item, 'skuId');
    var commerceEvidence = productPrice(item) > 0 || Boolean(findNestedText(item, SHOP_KEYS, 0)) || Boolean(findNestedText(item, IMAGE_KEYS, 0));
    if (!(entityType && PRODUCT_ENTITY.test(entityType)) && !(strongIdentity && commerceEvidence)) return null;
    return {
      id: id,
      name: name,
      spec: normalizeText(firstValue(item, SPEC_KEYS), 200),
      priceFen: productPrice(item),
      shopName: normalizeText(findNestedText(item, SHOP_KEYS, 0), 160),
      imageUrl: normalizeImage(findNestedText(item, IMAGE_KEYS, 0)),
      source: '',
    };
  }

  function mergeExtractedProduct(existing, incoming) {
    if (!existing) return incoming;
    return {
      id: incoming.id,
      name: incoming.name || existing.name || '',
      spec: incoming.spec || existing.spec || '',
      priceFen: Number(incoming.priceFen || existing.priceFen || 0),
      shopName: incoming.shopName || existing.shopName || '',
      imageUrl: incoming.imageUrl || existing.imageUrl || '',
      source: incoming.source || existing.source || '',
    };
  }

  function parameterValues(text) {
    var result = {};
    var valid = true;
    var parts = String(text || '').split('&');
    for (var i = 0; i < parts.length; i += 1) {
      if (!parts[i]) continue;
      var separator = parts[i].indexOf('=');
      var rawKey = separator >= 0 ? parts[i].slice(0, separator) : parts[i];
      var rawValue = separator >= 0 ? parts[i].slice(separator + 1) : '';
      var key;
      var value;
      try {
        key = decodeURIComponent(rawKey.replace(/\+/g, ' '));
      } catch (_) {
        key = rawKey;
        valid = false;
      }
      try {
        value = decodeURIComponent(rawValue.replace(/\+/g, ' '));
      } catch (_) {
        value = rawValue;
        valid = false;
      }
      if (!Array.isArray(result[key])) result[key] = [];
      result[key].push(value);
    }
    result.__valid = valid;
    return result;
  }

  function queryParamValues(text) {
    var query = String(text || '');
    if (query.indexOf('#') >= 0) query = query.slice(0, query.indexOf('#'));
    var marker = query.indexOf('?');
    if (marker < 0) return { __valid: true };
    return parameterValues(query.slice(marker + 1));
  }

  function formParamValues(text) {
    return parameterValues(String(text || ''));
  }

  function lastParams(lists) {
    var result = {};
    Object.keys(lists).forEach(function (key) {
      if (key === '__valid') return;
      result[key] = lists[key][lists[key].length - 1];
    });
    return result;
  }

  function queryParams(text) {
    return lastParams(queryParamValues(text));
  }

  function formParams(text) {
    return lastParams(formParamValues(text));
  }

  function jsonObject(value) {
    if (!value) return {};
    try {
      var parsed = typeof value === 'string' ? JSON.parse(value) : value;
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch (_) {
      return {};
    }
  }

  function topLevelJsonKeyCount(text, wanted) {
    text = String(text || '').trim();
    if (!text || text.charAt(0) !== '{') return 0;
    var depth = 0;
    var inString = false;
    var escaped = false;
    var token = '';
    var expectingKey = false;
    var count = 0;
    for (var i = 0; i < text.length; i += 1) {
      var character = text.charAt(i);
      if (inString) {
        if (escaped) { escaped = false; token += '\\' + character; continue; }
        if (character === '\\') { escaped = true; continue; }
        if (character === '"') {
          inString = false;
          if (depth === 1 && expectingKey) {
            var cursor = i + 1;
            while (/\s/.test(text.charAt(cursor))) cursor += 1;
            var decodedKey = '';
            try { decodedKey = JSON.parse('"' + token + '"'); } catch (_) { decodedKey = ''; }
            if (text.charAt(cursor) === ':' && decodedKey === wanted) count += 1;
          }
          token = '';
        } else token += character;
        continue;
      }
      if (character === '"') { inString = true; token = ''; continue; }
      if (character === '{' || character === '[') { depth += 1; expectingKey = depth === 1; continue; }
      if (character === '}' || character === ']') { depth -= 1; expectingKey = false; continue; }
      if (depth === 1 && character === ',') expectingKey = true;
      else if (depth === 1 && character === ':') expectingKey = false;
    }
    return count;
  }

  function requestMetadata(request) {
    request = request || {};
    var url = String(request.url || '');
    var urlHasControl = /[\u0000-\u001f\u007f]/.test(url);
    var urlMatch = urlHasControl ? null : url.match(/^https:\/\/api\.m\.jd\.com(?::443)?(\/[^?#]*)?(?:[?#]|$)/i);
    var host = urlMatch ? 'api.m.jd.com' : '';
    var path = urlMatch ? String(urlMatch[1] || '/') : '';
    var queryLists = queryParamValues(url);
    var bodyText = String(request.body || '');
    var trimmedBody = bodyText.replace(/^\s+/, '');
    var bodyLooksJson = trimmedBody.charAt(0) === '{';
    var jsonBodyValid = true;
    var requestJson = {};
    if (bodyLooksJson) {
      try {
        requestJson = JSON.parse(bodyText);
        jsonBodyValid = Boolean(requestJson) && typeof requestJson === 'object' && !Array.isArray(requestJson);
        if (!jsonBodyValid) requestJson = {};
      } catch (_) {
        jsonBodyValid = false;
      }
    }
    var formLists = bodyLooksJson ? { __valid: true } : formParamValues(bodyText);
    var jsonCount = bodyLooksJson ? topLevelJsonKeyCount(bodyText, 'functionId') : 0;
    var occurrences = [];
    (queryLists.functionId || []).forEach(function (value) { occurrences.push(value); });
    (formLists.functionId || []).forEach(function (value) { occurrences.push(value); });
    if (jsonCount === 1) occurrences.push(requestJson.functionId);
    else if (jsonCount > 1) {
      for (var duplicate = 0; duplicate < jsonCount; duplicate += 1) occurrences.push(requestJson.functionId);
    }
    var functionId = occurrences.length === 1 ? normalizeText(occurrences[0], 80) : '';
    var allowedFunctions = /^(?:search|searchByKeyWord|searchWare|pc_search_searchWare|wareBusiness|getWareBusiness|lite_wareBusiness|pingou_item|shopProductList|storeSearch|categorySearch)$/i;
    var accepted = host === 'api.m.jd.com' && (path === '/client.action' || path === '/api') && queryLists.__valid === true && formLists.__valid === true && jsonBodyValid && occurrences.length === 1 && Boolean(functionId) && allowedFunctions.test(functionId);
    var query = queryParams(url);
    var form = bodyLooksJson ? {} : formParams(bodyText);
    var businessBody = jsonObject(query.body || form.body || requestJson.body);
    var page = Number(firstValue(businessBody, PAGE_KEYS) || firstValue(requestJson, PAGE_KEYS) || query.page || form.page || 0);
    return {
      accepted: accepted,
      functionId: functionId,
      pageNum: isFinite(page) && page > 0 ? Math.floor(page) : 0,
      source: functionId || 'unknown',
    };
  }

  function extractWareBusinessFloorProduct(payload) {
    if (!payload || typeof payload !== 'object' || !Array.isArray(payload.floors)) return null;
    var masterData = null;
    var priceData = null;
    for (var i = 0; i < payload.floors.length; i += 1) {
      var floor = payload.floors[i];
      if (!floor || typeof floor !== 'object' || !floor.data || typeof floor.data !== 'object') continue;
      if (floor.mId === 'bpMasterdata') masterData = floor.data;
      else if (floor.mId === 'bpJPrice') priceData = floor.data;
    }
    if (!masterData || !masterData.wareInfo || typeof masterData.wareInfo !== 'object') return null;
    var wareInfo = masterData.wareInfo;
    var id = normalizeText(firstValue(wareInfo, ID_KEYS), 24);
    var name = normalizeText(firstValue(wareInfo, ['wname', 'wareName', 'skuName', 'wareTitle', 'name', 'title']), 300);
    if (!/^\d{5,24}$/.test(id) || !name) return null;

    var priceFen = 0;
    var priceKeys = ['jprice', 'jdPrice', 'price'];
    if (priceData && priceData.priceInfo && typeof priceData.priceInfo === 'object') {
      for (var priceIndex = 0; priceIndex < priceKeys.length && !priceFen; priceIndex += 1) {
        priceFen = strictFloorPriceFen(priceData.priceInfo[priceKeys[priceIndex]], 0);
      }
    }
    if (!priceFen && masterData.priceInfo && typeof masterData.priceInfo === 'object') {
      for (var fallbackIndex = 0; fallbackIndex < priceKeys.length && !priceFen; fallbackIndex += 1) {
        priceFen = strictFloorPriceFen(masterData.priceInfo[priceKeys[fallbackIndex]], 0);
      }
    }

    var shopName = '';
    var shopInfo = masterData.shopInfo;
    if (shopInfo && typeof shopInfo === 'object' && shopInfo.shop && typeof shopInfo.shop === 'object') {
      shopName = normalizeText(firstValue(shopInfo.shop, ['shopName', 'goodShopName', 'venderName', 'vendorName', 'name', 'nameB']), 160);
    }

    var imageUrl = '';
    if (Array.isArray(masterData.wareImage)) {
      for (var imageIndex = 0; imageIndex < masterData.wareImage.length && !imageUrl; imageIndex += 1) {
        var image = masterData.wareImage[imageIndex];
        if (!image || typeof image !== 'object') continue;
        var imageKeys = ['share', 'big', 'small', 'imageUrl', 'imageurl'];
        for (var imageKeyIndex = 0; imageKeyIndex < imageKeys.length && !imageUrl; imageKeyIndex += 1) {
          imageUrl = normalizeImage(image[imageKeys[imageKeyIndex]]);
        }
      }
    }
    return {
      id: id,
      name: name,
      spec: normalizeText(firstValue(wareInfo, SPEC_KEYS), 200),
      priceFen: priceFen,
      shopName: shopName,
      imageUrl: imageUrl,
      source: '',
    };
  }

  function extractProducts(payload) {
    var map = {};
    var order = [];
    var floorProduct = extractWareBusinessFloorProduct(payload);
    var pageNum = 0;
    if (Array.isArray(payload && payload.floors)) {
      if (!floorProduct) return { pageNum: pageNum, products: [] };
      map[floorProduct.id] = floorProduct;
      order.push(floorProduct.id);
      return { pageNum: pageNum, products: order.map(function (id) { return map[id]; }) };
    }
    var stack = [{ value: payload, depth: 0, productContext: false, blocked: false }];
    var nodes = 0;
    while (stack.length && nodes < MAX_NODES) {
      var entry = stack.pop();
      var value = entry.value;
      nodes += 1;
      if (!value || typeof value !== 'object' || entry.depth > MAX_DEPTH || entry.blocked) continue;
      if (!Array.isArray(value)) {
        if (!pageNum) {
          var page = Number(firstValue(value, PAGE_KEYS));
          if (isFinite(page) && page > 0) pageNum = Math.floor(page);
        }
        if (entry.productContext) {
          var product = productFromObject(value, true);
          if (product) {
            if (!own(map, product.id)) order.push(product.id);
            map[product.id] = mergeExtractedProduct(map[product.id], product);
          }
        }
      }
      if (Array.isArray(value)) {
        for (var a = value.length - 1; a >= 0; a -= 1) {
          if (value[a] && typeof value[a] === 'object') stack.push({ value: value[a], depth: entry.depth + 1, productContext: entry.productContext, blocked: false });
        }
      } else {
        var keys = Object.keys(value);
        for (var k = keys.length - 1; k >= 0; k -= 1) {
          var child = value[keys[k]];
          if (!child || typeof child !== 'object') continue;
          var blocked = isSensitiveName(keys[k]);
          stack.push({
            value: child,
            depth: entry.depth + 1,
            productContext: !blocked && PRODUCT_CONTAINERS.test(keys[k]),
            blocked: blocked,
          });
        }
      }
    }
    return { pageNum: pageNum, products: order.map(function (id) { return map[id]; }) };
  }

  function emptyHealth() {
    return { lastWriteAt: 0, lastWriteOk: null, stateBytes: 0, lastError: '', scriptVersion: SCRIPT_VERSION };
  }

  function emptyState() {
    return { version: 2, generation: 0, roundId: '', bank: -1, active: null, history: {}, lastFinished: null, health: emptyHealth() };
  }

  function validIdentity(generation, roundId, bank) {
    return finiteInteger(generation, 1, Number.MAX_SAFE_INTEGER || 9007199254740991) && normalizeText(roundId, 160) === String(roundId || '') && Boolean(roundId) && finiteInteger(bank, 0, BANK_COUNT - 1) && bank === (generation - 1) % BANK_COUNT;
  }

  function normalizeEventProduct(item, requireExact) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
    if (requireExact && !exactKeys(item, EVENT_PRODUCT_KEYS)) return null;
    var id = normalizeText(item.id, 24);
    var name = normalizeText(item.name, 300);
    var priceFen = Number(item.priceFen || 0);
    var source = normalizeText(item.source, 80);
    if (!/^\d{5,24}$/.test(id) || typeof item.name !== 'string' || typeof item.spec !== 'string' || typeof item.priceFen !== 'number' || typeof item.shopName !== 'string' || typeof item.imageUrl !== 'string' || typeof item.source !== 'string' || !finiteInteger(priceFen, 0, 999999999999) || normalizeImage(item.imageUrl) !== item.imageUrl) return null;
    if (requireExact && (item.id !== id || item.name !== name || item.spec !== normalizeText(item.spec, 200) || item.shopName !== normalizeText(item.shopName, 160) || item.source !== source || source === 'unknown')) return null;
    return {
      id: id,
      name: name,
      spec: normalizeText(item.spec, 200),
      priceFen: priceFen,
      shopName: normalizeText(item.shopName, 160),
      imageUrl: normalizeImage(item.imageUrl),
      source: source === 'unknown' ? '' : source,
    };
  }

  function normalizeActiveProduct(item, requireExact) {
    if (!item || typeof item !== 'object' || (requireExact && !exactKeys(item, ACTIVE_PRODUCT_KEYS))) return null;
    var product = normalizeEventProduct(item, false);
    if (!product || !finiteInteger(Number(item.seenAt || 0), 0, Number.MAX_SAFE_INTEGER || 9007199254740991)) return null;
    product.seenAt = Number(item.seenAt || 0);
    return product;
  }

  function normalizeHistoryItem(item, id, requireExact) {
    if (!item || typeof item !== 'object' || (requireExact && !exactKeys(item, HISTORY_KEYS))) return null;
    var normalizedId = normalizeText(item.id || id, 24);
    if (normalizedId !== String(id || normalizedId) || !/^\d{5,24}$/.test(normalizedId)) return null;
    var numericKeys = ['firstPriceFen', 'previousValidPriceFen', 'lastValidPriceFen', 'lastObservedPriceFen', 'lowestPriceFen', 'highestPriceFen', 'firstSeenAt', 'lastSeenAt', 'observationCount', 'lastDeltaFen'];
    for (var n = 0; n < numericKeys.length; n += 1) if (!isFinite(Number(item[numericKeys[n]] || 0))) return null;
    return {
      id: normalizedId,
      name: normalizeText(item.name, 300),
      spec: normalizeText(item.spec, 200),
      shopName: normalizeText(item.shopName, 160),
      imageUrl: normalizeImage(item.imageUrl),
      source: normalizeText(item.source, 80) === 'unknown' ? '' : normalizeText(item.source, 80),
      firstPriceFen: Number(item.firstPriceFen || 0),
      previousValidPriceFen: Number(item.previousValidPriceFen || 0),
      lastValidPriceFen: Number(item.lastValidPriceFen || 0),
      lastObservedPriceFen: Number(item.lastObservedPriceFen || 0),
      lowestPriceFen: Number(item.lowestPriceFen || 0),
      highestPriceFen: Number(item.highestPriceFen || 0),
      firstSeenAt: Number(item.firstSeenAt || 0),
      lastSeenAt: Number(item.lastSeenAt || 0),
      observationCount: Number(item.observationCount || 0),
      lastPriceChange: normalizeText(item.lastPriceChange, 16) || 'unknown',
      lastDeltaFen: Number(item.lastDeltaFen || 0),
      lastRoundId: normalizeText(item.lastRoundId, 160),
    };
  }

  function normalizePages(value) {
    if (!Array.isArray(value)) return null;
    var pages = [];
    for (var i = 0; i < value.length; i += 1) {
      var page = Number(value[i]);
      if (!finiteInteger(page, 1, 1000000)) return null;
      if (pages.indexOf(page) === -1) pages.push(page);
    }
    return pages;
  }

  function normalizeActive(active, stateIdentity, requireExact) {
    if (!active || typeof active !== 'object' || (requireExact && !exactKeys(active, ACTIVE_KEYS))) return null;
    if (Number(active.generation) !== stateIdentity.generation || String(active.roundId || '') !== stateIdentity.roundId || Number(active.bank) !== stateIdentity.bank) return null;
    var pages = normalizePages(active.pages);
    if (!pages || !Array.isArray(active.order) || !active.products || typeof active.products !== 'object' || Array.isArray(active.products)) return null;
    var products = {};
    var order = [];
    for (var i = 0; i < active.order.length; i += 1) {
      var id = String(active.order[i] || '');
      if (order.indexOf(id) >= 0 || !own(active.products, id)) return null;
      var product = normalizeActiveProduct(active.products[id], requireExact);
      if (!product || product.id !== id) return null;
      products[id] = product;
      order.push(id);
    }
    if (Object.keys(active.products).length !== order.length) return null;
    if (!finiteInteger(Number(active.startedAt || 0), 0, Number.MAX_SAFE_INTEGER || 9007199254740991) || !finiteInteger(Number(active.updatedAt || 0), 0, Number.MAX_SAFE_INTEGER || 9007199254740991) || !finiteInteger(Number(active.responseCount || 0), 0, 1000000000)) return null;
    return {
      generation: stateIdentity.generation,
      roundId: stateIdentity.roundId,
      bank: stateIdentity.bank,
      startedAt: Number(active.startedAt || 0),
      updatedAt: Number(active.updatedAt || 0),
      responseCount: Number(active.responseCount || 0),
      pages: pages,
      order: order,
      products: products,
    };
  }

  function normalizeSummary(summary, requireExact) {
    if (!summary || typeof summary !== 'object' || (requireExact && !exactKeys(summary, SUMMARY_KEYS))) return null;
    var result = {};
    for (var i = 0; i < SUMMARY_KEYS.length; i += 1) {
      var value = Number(summary[SUMMARY_KEYS[i]] || 0);
      if (!finiteInteger(value, 0, 1000000000)) return null;
      result[SUMMARY_KEYS[i]] = value;
    }
    return result;
  }

  function normalizeLastFinished(last, stateIdentity, requireExact) {
    if (!last) return null;
    if (typeof last !== 'object' || (requireExact && !exactKeys(last, LAST_FINISHED_KEYS))) return null;
    var lastGeneration = Number(last.generation);
    var lastRoundId = String(last.roundId || '');
    var lastBank = Number(last.bank);
    if (!validIdentity(lastGeneration, lastRoundId, lastBank)) return null;
    var commitId = normalizeText(last.commitId, 160);
    var pages = normalizePages(last.pages);
    var summary = normalizeSummary(last.summary, requireExact);
    if (!commitId || !pages || !summary || !Array.isArray(last.order) || !Array.isArray(last.comparisons)) return null;
    var order = last.order.map(function (id) { return String(id || ''); });
    if (order.some(function (id) { return !/^\d{5,24}$/.test(id); }) || order.length !== last.comparisons.length) return null;
    var comparisons = [];
    for (var i = 0; i < last.comparisons.length; i += 1) {
      var comparison = last.comparisons[i];
      if (!Array.isArray(comparison) || comparison.length !== 3 || !isFinite(Number(comparison[0])) || !isFinite(Number(comparison[2]))) return null;
      comparisons.push([Number(comparison[0]), normalizeText(comparison[1], 16), Number(comparison[2])]);
    }
    return {
      generation: lastGeneration,
      roundId: lastRoundId,
      bank: lastBank,
      commitId: commitId,
      startedAt: Number(last.startedAt || 0),
      updatedAt: Number(last.updatedAt || 0),
      finishedAt: Number(last.finishedAt || 0),
      responseCount: Number(last.responseCount || 0),
      pages: pages,
      order: order,
      comparisons: comparisons,
      summary: summary,
    };
  }

  function normalizeHealth(health, requireExact) {
    if (!health || typeof health !== 'object' || (requireExact && !exactKeys(health, HEALTH_KEYS))) return null;
    return {
      lastWriteAt: Number(health.lastWriteAt || 0),
      lastWriteOk: health.lastWriteOk === null ? null : Boolean(health.lastWriteOk),
      stateBytes: Number(health.stateBytes || 0),
      lastError: normalizeText(health.lastError, 300),
      scriptVersion: SCRIPT_VERSION,
    };
  }

  function parseLegacyState(parsed) {
    if (!parsed || Number(parsed.version) !== 1) return null;
    var state = emptyState();
    var oldHistory = parsed.history && typeof parsed.history === 'object' ? parsed.history : {};
    Object.keys(oldHistory).forEach(function (id) {
      var item = normalizeHistoryItem(oldHistory[id], id, false);
      if (item) state.history[id] = item;
    });
    return state;
  }

  function parseStateRecord(value) {
    if (value == null || value === '') return emptyState();
    var parsed;
    try { parsed = typeof value === 'string' ? JSON.parse(value) : value; } catch (_) { return null; }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    if (Number(parsed.version) === 1) return parseLegacyState(parsed);
    if (!exactKeys(parsed, STATE_KEYS) || parsed.version !== 2) return null;
    var generation = Number(parsed.generation);
    var roundId = String(parsed.roundId || '');
    var bank = Number(parsed.bank);
    if (parsed.generation !== generation || parsed.roundId !== roundId || parsed.bank !== bank) return null;
    if (generation === 0 && roundId === '' && bank === -1) {
      if (parsed.active !== null || parsed.lastFinished !== null || Object.keys(parsed.history || {}).length || !exactKeys(parsed.history, [])) return null;
      var empty = emptyState();
      var emptyHealthValue = normalizeHealth(parsed.health, true);
      if (!emptyHealthValue) return null;
      empty.health = emptyHealthValue;
      return empty;
    }
    if (!validIdentity(generation, roundId, bank)) return null;
    var identity = { generation: generation, roundId: roundId, bank: bank };
    if (!parsed.history || typeof parsed.history !== 'object' || Array.isArray(parsed.history)) return null;
    var history = {};
    var historyIds = Object.keys(parsed.history);
    for (var i = 0; i < historyIds.length; i += 1) {
      var historyItem = normalizeHistoryItem(parsed.history[historyIds[i]], historyIds[i], true);
      if (!historyItem) return null;
      history[historyIds[i]] = historyItem;
    }
    var active = parsed.active === null ? null : normalizeActive(parsed.active, identity, true);
    if (parsed.active !== null && !active) return null;
    var lastFinished = parsed.lastFinished === null ? null : normalizeLastFinished(parsed.lastFinished, identity, true);
    if (parsed.lastFinished !== null && !lastFinished) return null;
    var health = normalizeHealth(parsed.health, true);
    if (!health) return null;
    return { version: 2, generation: generation, roundId: roundId, bank: bank, active: active, history: history, lastFinished: lastFinished, health: health };
  }

  function safeState(value) {
    return parseStateRecord(value) || emptyState();
  }

  function startActive(rawState, options) {
    options = options || {};
    var now = Number(options.now || Date.now());
    var state = safeState(rawState);
    var generation = Number(options.generation || state.generation || 1);
    var roundId = String(options.roundId || (String(now) + '-' + Math.random().toString(36).slice(2, 10)));
    var bank = options.bank == null ? (generation - 1) % BANK_COUNT : Number(options.bank);
    state.version = 2;
    state.generation = generation;
    state.roundId = roundId;
    state.bank = bank;
    state.active = {
      generation: generation,
      roundId: roundId,
      bank: bank,
      startedAt: now,
      updatedAt: now,
      responseCount: 0,
      pages: [],
      order: [],
      products: {},
    };
    return state;
  }

  function summarizeActive(active) {
    return {
      total: active && Array.isArray(active.order) ? active.order.length : 0,
      responseCount: active ? Number(active.responseCount || 0) : 0,
      pages: active && Array.isArray(active.pages) ? active.pages.slice() : [],
    };
  }

  function mergeCapture(rawState, capture, options) {
    options = options || {};
    capture = capture || {};
    var now = Number(options.now || Date.now());
    var state = safeState(rawState);
    if (!state.active) state = startActive(state, {
      now: Number(options.startedAt || now),
      roundId: options.roundId || state.roundId || 'local-round',
      generation: options.generation || state.generation || 1,
      bank: options.bank == null ? (state.bank >= 0 ? state.bank : 0) : options.bank,
    });
    var active = state.active;
    active.updatedAt = Math.max(Number(active.updatedAt || 0), now);
    active.responseCount = Number(active.responseCount || 0) + 1;
    var pageNum = Number(capture.pageNum || 0);
    if (pageNum > 0 && active.pages.indexOf(pageNum) === -1) active.pages.push(pageNum);
    var products = Array.isArray(capture.products) ? capture.products : [];
    for (var i = 0; i < products.length; i += 1) {
      var item = normalizeEventProduct(products[i], false);
      if (!item) continue;
      var existing = active.products[item.id];
      if (!existing && !item.name) continue;
      var incomingSource = item.source === 'unknown' ? '' : item.source;
      var normalized = {
        id: item.id,
        name: item.name || (existing && existing.name) || '',
        spec: item.spec || (existing && existing.spec) || '',
        priceFen: Number(item.priceFen || (existing && existing.priceFen) || 0),
        shopName: item.shopName || (existing && existing.shopName) || '',
        imageUrl: item.imageUrl || (existing && existing.imageUrl) || '',
        source: incomingSource || (existing && existing.source) || '',
        seenAt: now + i,
      };
      if (!existing) active.order.push(normalized.id);
      active.products[normalized.id] = normalized;
    }
    return state;
  }

  function processBody(body, rawState, request, options) {
    options = options || {};
    var state = safeState(rawState);
    var metadata = requestMetadata(request);
    if (!metadata.accepted) return { state: state, accepted: false, parseError: false, summary: summarizeActive(state.active) };
    var payload;
    try { payload = JSON.parse(String(body || '')); }
    catch (_) { return { state: state, accepted: true, parseError: true, summary: summarizeActive(state.active) }; }
    var extracted = extractProducts(payload);
    extracted.pageNum = extracted.pageNum || metadata.pageNum;
    extracted.source = metadata.source;
    for (var i = 0; i < extracted.products.length; i += 1) extracted.products[i].source = metadata.source;
    state = mergeCapture(state, extracted, options);
    return { state: state, accepted: true, parseError: false, extracted: extracted, summary: summarizeActive(state.active) };
  }

  function compareProduct(product, historyItem) {
    var item = {
      id: String(product.id || ''), name: String(product.name || ''), spec: String(product.spec || ''),
      priceFen: Number(product.priceFen || 0), shopName: String(product.shopName || ''),
      imageUrl: String(product.imageUrl || ''), source: String(product.source || ''),
      seenAt: Number(product.seenAt || 0), previousPriceFen: historyItem ? Number(historyItem.lastValidPriceFen || 0) : 0,
      deltaFen: 0, priceChange: 'unknown',
    };
    if (!item.priceFen) item.priceChange = 'unknown';
    else if (!historyItem) item.priceChange = 'first';
    else if (!item.previousPriceFen) item.priceChange = 'unknown';
    else {
      item.deltaFen = item.priceFen - item.previousPriceFen;
      item.priceChange = item.deltaFen < 0 ? 'down' : (item.deltaFen > 0 ? 'up' : 'same');
    }
    return item;
  }

  function buildPreview(rawState, options) {
    options = options || {};
    var state = safeState(rawState);
    var observed = [];
    if (state.active && state.active.products && Array.isArray(state.active.order)) {
      for (var i = 0; i < state.active.order.length; i += 1) {
        var product = state.active.products[state.active.order[i]];
        if (product) observed.push(compareProduct(product, state.history[product.id]));
      }
    }
    var groups = {
      observed: observed,
      firstObserved: observed.filter(function (item) { return item.priceChange === 'first'; }),
      priceDown: observed.filter(function (item) { return item.priceChange === 'down'; }),
      priceUp: observed.filter(function (item) { return item.priceChange === 'up'; }),
      priceSame: observed.filter(function (item) { return item.priceChange === 'same'; }),
      priceUnknown: observed.filter(function (item) { return item.priceChange === 'unknown'; }),
    };
    return {
      status: state.active ? 'active' : 'idle', generatedAt: Number(options.now || Date.now()),
      startedAt: state.active ? Number(state.active.startedAt || 0) : 0,
      updatedAt: state.active ? Number(state.active.updatedAt || 0) : 0,
      responseCount: state.active ? Number(state.active.responseCount || 0) : 0,
      pages: state.active && Array.isArray(state.active.pages) ? state.active.pages.slice() : [],
      summary: {
        total: observed.length, firstObserved: groups.firstObserved.length, priceDown: groups.priceDown.length,
        priceUp: groups.priceUp.length, priceSame: groups.priceSame.length, priceUnknown: groups.priceUnknown.length,
        historyCount: Object.keys(state.history || {}).length,
      },
      groups: groups,
      health: state.health,
    };
  }

  function finishActive(rawState, options) {
    options = options || {};
    var now = Number(options.now || Date.now());
    var state = safeState(rawState);
    if (!state.active) return { state: state, report: null, changed: false };
    var report = buildPreview(state, { now: now });
    report.status = 'finished';
    report.finishedAt = now;
    var active = state.active;
    var comparisons = [];
    for (var i = 0; i < report.groups.observed.length; i += 1) {
      var compared = report.groups.observed[i];
      var old = state.history[compared.id];
      var valid = Number(compared.priceFen || 0);
      var previousValid = old ? Number(old.lastValidPriceFen || 0) : 0;
      var lastValid = valid || previousValid;
      comparisons.push([compared.previousPriceFen, compared.priceChange, compared.priceFen]);
      state.history[compared.id] = {
        id: compared.id,
        name: compared.name || (old && old.name) || '',
        spec: compared.spec || (old && old.spec) || '',
        shopName: compared.shopName || (old && old.shopName) || '',
        imageUrl: compared.imageUrl || (old && old.imageUrl) || '',
        source: (compared.source && compared.source !== 'unknown') ? compared.source : ((old && old.source) || ''),
        firstPriceFen: old ? Number(old.firstPriceFen || previousValid || valid) : valid,
        previousValidPriceFen: valid && previousValid ? previousValid : (old ? Number(old.previousValidPriceFen || 0) : 0),
        lastValidPriceFen: lastValid,
        lastObservedPriceFen: valid,
        lowestPriceFen: valid ? Math.min(Number(old && old.lowestPriceFen || valid), valid) : Number(old && old.lowestPriceFen || lastValid),
        highestPriceFen: valid ? Math.max(Number(old && old.highestPriceFen || valid), valid) : Number(old && old.highestPriceFen || lastValid),
        firstSeenAt: old ? Number(old.firstSeenAt || compared.seenAt || now) : Number(compared.seenAt || now),
        lastSeenAt: Number(compared.seenAt || now),
        observationCount: (old ? Number(old.observationCount || 0) : 0) + 1,
        lastPriceChange: compared.priceChange,
        lastDeltaFen: Number(compared.deltaFen || 0),
        lastRoundId: String(active.roundId || ''),
      };
    }
    report.summary.historyCount = Object.keys(state.history).length;
    state.lastFinished = {
      generation: state.generation,
      roundId: state.roundId,
      bank: state.bank,
      commitId: normalizeText(options.commitId, 160),
      startedAt: Number(active.startedAt || 0),
      updatedAt: Number(active.updatedAt || 0),
      finishedAt: now,
      responseCount: Number(active.responseCount || 0),
      pages: active.pages.slice(),
      order: active.order.slice(),
      comparisons: comparisons,
      summary: report.summary,
    };
    state.active = null;
    return { state: state, report: report, changed: true };
  }

  function utf8Bytes(text) {
    text = String(text || '');
    try { return unescape(encodeURIComponent(text)).length; } catch (_) { return text.length; }
  }

  function serializedState(state, now, writeOk, errorText) {
    state.health = state.health && typeof state.health === 'object' ? state.health : emptyHealth();
    state.health.lastWriteAt = Number(now || 0);
    state.health.lastWriteOk = Boolean(writeOk);
    state.health.lastError = normalizeText(errorText, 300);
    state.health.scriptVersion = SCRIPT_VERSION;
    var serialized = '';
    for (var i = 0; i < 8; i += 1) {
      serialized = JSON.stringify(state);
      var bytes = utf8Bytes(serialized);
      if (state.health.stateBytes === bytes) return serialized;
      state.health.stateBytes = bytes;
    }
    return JSON.stringify(state);
  }

  function makeControl(options) {
    options = options || {};
    return {
      version: 2,
      phase: String(options.phase || ''),
      generation: Number(options.generation || 0),
      roundId: String(options.roundId || ''),
      bank: Number(options.bank == null ? -1 : options.bank),
      operationId: String(options.operationId || ''),
      startedAt: Number(options.startedAt || 0),
      closingAt: Number(options.closingAt || 0),
      committedAt: Number(options.committedAt || 0),
      commitId: String(options.commitId || ''),
    };
  }

  function safeControl(value) {
    if (value == null || value === '') return null;
    var parsed;
    try { parsed = typeof value === 'string' ? JSON.parse(value) : value; } catch (_) { return null; }
    if (!exactKeys(parsed, CONTROL_KEYS) || parsed.version !== 2) return null;
    var phase = String(parsed.phase || '');
    var generation = Number(parsed.generation);
    var bank = Number(parsed.bank);
    var startedAt = Number(parsed.startedAt);
    var closingAt = Number(parsed.closingAt);
    var committedAt = Number(parsed.committedAt);
    var roundId = String(parsed.roundId || '');
    var operationId = String(parsed.operationId || '');
    var commitId = String(parsed.commitId || '');
    if (parsed.generation !== generation || parsed.bank !== bank || parsed.startedAt !== startedAt || parsed.closingAt !== closingAt || parsed.committedAt !== committedAt || parsed.roundId !== roundId || parsed.operationId !== operationId || parsed.commitId !== commitId) return null;
    if (['starting', 'open', 'closing', 'finished'].indexOf(phase) < 0 || !validIdentity(generation, roundId, bank)) return null;
    if (!normalizeText(operationId, 160) || normalizeText(operationId, 160) !== operationId) return null;
    if (!finiteInteger(startedAt, 0, Number.MAX_SAFE_INTEGER || 9007199254740991) || !finiteInteger(closingAt, 0, Number.MAX_SAFE_INTEGER || 9007199254740991) || !finiteInteger(committedAt, 0, Number.MAX_SAFE_INTEGER || 9007199254740991)) return null;
    if ((phase === 'starting' || phase === 'open') && (closingAt !== 0 || committedAt !== 0 || commitId !== '')) return null;
    if (phase === 'closing' && (!(closingAt > 0) || committedAt !== 0 || !normalizeText(commitId, 160))) return null;
    if (phase === 'finished' && (!(closingAt > 0) || !(committedAt >= closingAt) || !normalizeText(commitId, 160))) return null;
    return makeControl({ phase: phase, generation: generation, roundId: roundId, bank: bank, operationId: operationId, startedAt: startedAt, closingAt: closingAt, committedAt: committedAt, commitId: commitId });
  }

  function sameIdentity(left, right) {
    return Boolean(left && right && left.generation === right.generation && left.roundId === right.roundId && left.bank === right.bank);
  }

  function slotKey(bank, index) {
    return SLOT_PREFIX + String(bank) + '.' + String(index);
  }

  function hash32(value) {
    var text = String(value || '');
    var hash = 2166136261;
    for (var i = 0; i < text.length; i += 1) {
      hash ^= text.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    return hash >>> 0;
  }

  function fingerprint(value) {
    var text = String(value || '');
    var first = hash32(text).toString(16);
    var second = hash32('v2\u0000' + text).toString(16);
    return ('00000000' + first).slice(-8) + ('00000000' + second).slice(-8);
  }

  function canonicalCapture(extracted) {
    var products = [];
    var input = extracted && Array.isArray(extracted.products) ? extracted.products : [];
    for (var i = 0; i < input.length; i += 1) {
      var product = normalizeEventProduct(input[i], false);
      if (product) products.push(product);
    }
    return {
      pageNum: finiteInteger(Number(extracted && extracted.pageNum || 0), 0, 1000000) ? Number(extracted.pageNum || 0) : 0,
      source: normalizeText(extracted && extracted.source, 80),
      products: products,
    };
  }

  function captureIdFor(control, observedAt, sessionIndex, payloadFingerprint, nonce) {
    return 'c-' + fingerprint([
      control.generation, control.roundId, control.bank, observedAt,
      String(sessionIndex || ''), payloadFingerprint, nonce,
    ].join('\u0000'));
  }

  function makeEventEnvelope(metadata, products, chunkIndex, chunkCount) {
    return {
      version: 2,
      generation: metadata.generation,
      roundId: metadata.roundId,
      bank: metadata.bank,
      captureId: metadata.captureId,
      observedAt: metadata.observedAt,
      sessionIndex: metadata.sessionIndex,
      payloadFingerprint: metadata.payloadFingerprint,
      nonce: metadata.nonce,
      chunkIndex: chunkIndex,
      chunkCount: chunkCount,
      pageNum: metadata.pageNum,
      source: metadata.source,
      products: products,
    };
  }

  function buildEventChunks(controlValue, extracted, request, now, explicitNonce) {
    var control = safeControl(controlValue);
    if (!control) control = controlValue && typeof controlValue === 'object' ? makeControl(controlValue) : null;
    if (!control || !sameIdentity(control, control)) return { captureId: '', raws: [], error: 'invalid-control' };
    var canonical = canonicalCapture(extracted || {});
    var sessionIndex = normalizeText(request && request.sessionIndex, 80);
    var nonce = normalizeText(explicitNonce, 80);
    if (!nonce) nonce = fingerprint(String(now) + '\u0000' + String(Math.random()) + '\u0000' + String(Math.random()));
    var payloadFingerprint = fingerprint(JSON.stringify(canonical));
    var captureId = captureIdFor(control, Number(now || 0), sessionIndex, payloadFingerprint, nonce);
    var metadata = {
      generation: control.generation, roundId: control.roundId, bank: control.bank,
      captureId: captureId, observedAt: Number(now || 0), sessionIndex: sessionIndex,
      payloadFingerprint: payloadFingerprint, nonce: nonce, pageNum: canonical.pageNum, source: canonical.source,
    };
    var groups = [];
    var current = [];
    for (var i = 0; i < canonical.products.length; i += 1) {
      var candidate = current.concat([canonical.products[i]]);
      var conservativeRaw = JSON.stringify(makeEventEnvelope(metadata, candidate, 999, 999));
      if (utf8Bytes(conservativeRaw) > MAX_SLOT_VALUE_BYTES && current.length) {
        groups.push(current);
        current = [canonical.products[i]];
      } else current = candidate;
      if (utf8Bytes(JSON.stringify(makeEventEnvelope(metadata, current, 999, 999))) > MAX_SLOT_VALUE_BYTES) return { captureId: captureId, raws: [], error: 'product-too-large' };
    }
    if (current.length || !canonical.products.length) groups.push(current);
    if (groups.length > MAX_CHUNKS) return { captureId: captureId, raws: [], error: 'too-many-chunks' };
    var raws = groups.map(function (group, index) { return JSON.stringify(makeEventEnvelope(metadata, group, index, groups.length)); });
    if (raws.some(function (raw) { return utf8Bytes(raw) > MAX_SLOT_VALUE_BYTES; })) return { captureId: captureId, raws: [], error: 'chunk-too-large' };
    return { captureId: captureId, raws: raws, error: '', payloadFingerprint: payloadFingerprint };
  }

  function safeEventEnvelope(value, control) {
    var parsed;
    try { parsed = typeof value === 'string' ? JSON.parse(value) : value; } catch (_) { return null; }
    if (!exactKeys(parsed, EVENT_KEYS) || Number(parsed.version) !== 2 || parsed.version !== 2 || !sameIdentity(parsed, control)) return null;
    if (parsed.generation !== control.generation || parsed.roundId !== control.roundId || parsed.bank !== control.bank || typeof parsed.captureId !== 'string' || typeof parsed.sessionIndex !== 'string' || typeof parsed.payloadFingerprint !== 'string' || typeof parsed.nonce !== 'string' || typeof parsed.source !== 'string' || typeof parsed.observedAt !== 'number' || typeof parsed.chunkIndex !== 'number' || typeof parsed.chunkCount !== 'number' || typeof parsed.pageNum !== 'number') return null;
    if (!normalizeText(parsed.captureId, 64) || !normalizeText(parsed.payloadFingerprint, 32) || !normalizeText(parsed.nonce, 80)) return null;
    if (!finiteInteger(Number(parsed.observedAt), 0, Number.MAX_SAFE_INTEGER || 9007199254740991) || !finiteInteger(Number(parsed.chunkIndex), 0, MAX_CHUNKS - 1) || !finiteInteger(Number(parsed.chunkCount), 1, MAX_CHUNKS) || Number(parsed.chunkIndex) >= Number(parsed.chunkCount) || !finiteInteger(Number(parsed.pageNum), 0, 1000000)) return null;
    if (normalizeText(parsed.sessionIndex, 80) !== String(parsed.sessionIndex || '') || normalizeText(parsed.source, 80) !== String(parsed.source || '') || !Array.isArray(parsed.products)) return null;
    var products = [];
    for (var i = 0; i < parsed.products.length; i += 1) {
      var product = normalizeEventProduct(parsed.products[i], true);
      if (!product) return null;
      products.push(product);
    }
    var normalized = makeEventEnvelope({
      generation: Number(parsed.generation), roundId: String(parsed.roundId), bank: Number(parsed.bank),
      captureId: String(parsed.captureId), observedAt: Number(parsed.observedAt), sessionIndex: String(parsed.sessionIndex),
      payloadFingerprint: String(parsed.payloadFingerprint), nonce: String(parsed.nonce), pageNum: Number(parsed.pageNum), source: String(parsed.source),
    }, products, Number(parsed.chunkIndex), Number(parsed.chunkCount));
    if (normalized.captureId !== captureIdFor(control, normalized.observedAt, normalized.sessionIndex, normalized.payloadFingerprint, normalized.nonce)) return null;
    return normalized;
  }

  function readBankSnapshot(prefs, control) {
    var result = [];
    for (var i = 0; i < SLOT_COUNT; i += 1) result.push(prefs.get(slotKey(control.bank, i)));
    return result;
  }

  function rawSlotDigest(slots) {
    var framed = slots.map(function (value) {
      if (value == null) return '-1:';
      var text = String(value);
      return String(text.length) + ':' + text;
    }).join('|');
    return fingerprint(framed);
  }

  function decodeCaptureEvents(slots, controlValue) {
    var control = safeControl(controlValue);
    if (!control) control = controlValue && typeof controlValue === 'object' ? makeControl(controlValue) : null;
    if (!control || !Array.isArray(slots) || slots.length !== SLOT_COUNT) return [];
    var groups = {};
    for (var i = 0; i < slots.length; i += 1) {
      if (slots[i] == null || String(slots[i]) === '') continue;
      var envelope = safeEventEnvelope(slots[i], control);
      if (!envelope) continue;
      if (!groups[envelope.captureId]) groups[envelope.captureId] = { metadata: envelope, chunks: {}, invalid: false };
      var group = groups[envelope.captureId];
      var metadata = group.metadata;
      if (metadata.chunkCount !== envelope.chunkCount || metadata.observedAt !== envelope.observedAt || metadata.sessionIndex !== envelope.sessionIndex || metadata.payloadFingerprint !== envelope.payloadFingerprint || metadata.nonce !== envelope.nonce || metadata.pageNum !== envelope.pageNum || metadata.source !== envelope.source || own(group.chunks, String(envelope.chunkIndex))) group.invalid = true;
      else group.chunks[String(envelope.chunkIndex)] = envelope.products;
    }
    var events = [];
    Object.keys(groups).forEach(function (captureId) {
      var group = groups[captureId];
      var metadata = group.metadata;
      if (group.invalid || Object.keys(group.chunks).length !== metadata.chunkCount) return;
      var products = [];
      for (var index = 0; index < metadata.chunkCount; index += 1) {
        if (!own(group.chunks, String(index))) return;
        products = products.concat(group.chunks[String(index)]);
      }
      var canonical = { pageNum: metadata.pageNum, source: metadata.source, products: products };
      if (fingerprint(JSON.stringify(canonical)) !== metadata.payloadFingerprint) return;
      events.push({
        captureId: captureId, observedAt: metadata.observedAt, pageNum: metadata.pageNum,
        source: metadata.source, products: products,
      });
    });
    events.sort(function (left, right) {
      var time = Number(left.observedAt) - Number(right.observedAt);
      return time || String(left.captureId).localeCompare(String(right.captureId));
    });
    return events;
  }

  function applyEvents(rawState, controlValue, events, options) {
    options = options || {};
    var control = safeControl(controlValue);
    if (!control) control = controlValue && typeof controlValue === 'object' ? makeControl(controlValue) : null;
    var state = safeState(rawState);
    if (!control) return state;
    var startedAt = state.active && sameIdentity(state.active, control) ? state.active.startedAt : Number(options.startedAt || control.startedAt);
    state = startActive(state, { generation: control.generation, roundId: control.roundId, bank: control.bank, now: startedAt });
    for (var i = 0; i < events.length; i += 1) {
      state = mergeCapture(state, events[i], { now: Number(events[i].observedAt || startedAt) });
    }
    return state;
  }

  function prefRemove(prefs, key) {
    if (prefs && typeof prefs.remove === 'function') return prefs.remove(key);
    if (prefs && typeof prefs.set === 'function') return prefs.set(null, key);
    return false;
  }

  function cleanupOwned(prefs, owned) {
    for (var i = 0; i < owned.length; i += 1) {
      try {
        if (String(prefs.get(owned[i].key) || '') === owned[i].raw) prefRemove(prefs, owned[i].key);
      } catch (_) { /* Best effort: never remove a value that was not re-read as ours. */ }
    }
  }

  function probeOrder(captureId, chunkIndex) {
    var seed = captureId + '\u0000' + String(chunkIndex);
    var first = hash32(seed) % SLOT_COUNT;
    var step = (hash32(seed + '\u0000step') | 1) % SLOT_COUNT;
    if (!step) step = 1;
    var order = [];
    for (var i = 0; i < SLOT_COUNT; i += 1) order.push((first + i * step) % SLOT_COUNT);
    return order;
  }

  function persistCapture(runtime, initialControlRaw, extracted, now) {
    var control = safeControl(initialControlRaw);
    if (!control || control.phase !== 'open') return { written: false, stale: true, reason: 'not-open' };
    var random = runtime.random || Math.random;
    var nonce = fingerprint(String(now) + '\u0000' + String(random()) + '\u0000' + String(random()));
    var built = buildEventChunks(control, extracted, runtime.request || {}, now, nonce);
    if (!built.raws.length) return { written: false, stale: false, reason: built.error || 'empty-event' };
    var owned = [];
    for (var chunkIndex = 0; chunkIndex < built.raws.length; chunkIndex += 1) {
      var beforeRaw;
      try { beforeRaw = runtime.prefs.get(CONTROL_KEY); } catch (_) { cleanupOwned(runtime.prefs, owned); return { written: false, stale: false, reason: 'control-read' }; }
      if (String(beforeRaw || '') !== String(initialControlRaw || '')) {
        cleanupOwned(runtime.prefs, owned);
        return { written: false, stale: true, reason: 'ownership-changed' };
      }
      var raw = built.raws[chunkIndex];
      var order = probeOrder(built.captureId, chunkIndex);
      var selected = null;
      for (var probe = 0; probe < order.length; probe += 1) {
        var key = slotKey(control.bank, order[probe]);
        var existing;
        try { existing = runtime.prefs.get(key); } catch (_) { cleanupOwned(runtime.prefs, owned); return { written: false, stale: false, reason: 'slot-read' }; }
        if (existing == null || String(existing) === '') { selected = key; break; }
        if (String(existing) === raw) { selected = key; break; }
      }
      if (!selected) {
        cleanupOwned(runtime.prefs, owned);
        return { written: false, stale: false, reason: 'bank-full' };
      }
      var current = runtime.prefs.get(selected);
      if (String(current || '') !== raw) {
        var setResult;
        try { setResult = runtime.prefs.set(raw, selected); } catch (_) { setResult = false; }
        if (setResult === false || String(runtime.prefs.get(selected) || '') !== raw) {
          cleanupOwned(runtime.prefs, owned.concat([{ key: selected, raw: raw }]));
          return { written: false, stale: false, reason: 'slot-write' };
        }
      }
      owned.push({ key: selected, raw: raw });
      var afterRaw;
      try { afterRaw = runtime.prefs.get(CONTROL_KEY); } catch (_) { afterRaw = null; }
      if (String(afterRaw || '') !== String(initialControlRaw || '')) {
        cleanupOwned(runtime.prefs, owned);
        return { written: false, stale: true, reason: 'ownership-changed' };
      }
    }
    var finalRaw;
    try { finalRaw = runtime.prefs.get(CONTROL_KEY); } catch (_) { finalRaw = null; }
    if (String(finalRaw || '') !== String(initialControlRaw || '')) {
      cleanupOwned(runtime.prefs, owned);
      return { written: false, stale: true, reason: 'ownership-changed' };
    }
    return { written: true, stale: false, reason: '', captureId: built.captureId, slots: owned.map(function (entry) { return entry.key; }) };
  }

  function safeNotify(runtime, title, subtitle, message) {
    try { if (runtime && typeof runtime.notify === 'function') runtime.notify(title, subtitle, message); } catch (_) { /* response must still pass through */ }
  }

  function safeLog(runtime, message) {
    try { if (runtime && typeof runtime.log === 'function') runtime.log(message); } catch (_) { /* response must still pass through */ }
  }

  function main(runtime) {
    var originalBody = String(runtime && runtime.body || '');
    try {
      var now = runtime.now ? runtime.now() : Date.now();
      var metadata = requestMetadata(runtime.request || {});
      if (metadata.accepted) {
        var payload;
        try { payload = JSON.parse(originalBody); } catch (_) { payload = null; }
        if (payload) {
          var extracted = extractProducts(payload);
          extracted.pageNum = extracted.pageNum || metadata.pageNum;
          extracted.source = metadata.source;
          for (var i = 0; i < extracted.products.length; i += 1) extracted.products[i].source = metadata.source;
          if (extracted.products.length) {
            var initialControlRaw = runtime.prefs.get(CONTROL_KEY);
            var persisted = persistCapture(runtime, initialControlRaw, extracted, now);
            if (persisted.stale) safeNotify(runtime, '⚠️ 京东采集已放弃写入', '检测到轮次变化', '采集期间轮次已变化，为避免覆盖，本次仅原样放行响应。');
            else if (!persisted.written) safeNotify(runtime, '⚠️ 京东采集写入失败', '本地事件未确认写入', '京东响应已原样放行；事件银行可能已满或存储不可用。');
          }
        }
      }
    } catch (error) {
      safeLog(runtime, '[JdCaptureV2] ' + String(error && error.message ? error.message : error));
    } finally {
      try { runtime.done({ body: originalBody }); } catch (_) { /* $done itself is outside storage guarantees. */ }
    }
  }

  var exported = {
    PREF_KEY: PREF_KEY,
    CONTROL_KEY: CONTROL_KEY,
    SLOT_PREFIX: SLOT_PREFIX,
    BANK_COUNT: BANK_COUNT,
    SLOT_COUNT: SLOT_COUNT,
    MAX_SLOT_VALUE_BYTES: MAX_SLOT_VALUE_BYTES,
    CLOSE_GRACE_MS: CLOSE_GRACE_MS,
    SCRIPT_VERSION: SCRIPT_VERSION,
    CONTROL_KEYS: CONTROL_KEYS,
    EVENT_KEYS: EVENT_KEYS,
    EVENT_PRODUCT_KEYS: EVENT_PRODUCT_KEYS,
    requestMetadata: requestMetadata,
    extractProducts: extractProducts,
    emptyState: emptyState,
    parseStateRecord: parseStateRecord,
    safeState: safeState,
    startActive: startActive,
    summarizeActive: summarizeActive,
    mergeCapture: mergeCapture,
    processBody: processBody,
    buildPreview: buildPreview,
    finishActive: finishActive,
    utf8Bytes: utf8Bytes,
    serializedState: serializedState,
    makeControl: makeControl,
    safeControl: safeControl,
    sameIdentity: sameIdentity,
    slotKey: slotKey,
    fingerprint: fingerprint,
    buildEventChunks: buildEventChunks,
    safeEventEnvelope: safeEventEnvelope,
    readBankSnapshot: readBankSnapshot,
    rawSlotDigest: rawSlotDigest,
    decodeCaptureEvents: decodeCaptureEvents,
    applyEvents: applyEvents,
    persistCapture: persistCapture,
    prefRemove: prefRemove,
    main: main,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = exported;
  if (root) root.JdCaptureV1 = exported;

  function qxRuntime() {
    return {
      body: typeof $response !== 'undefined' && $response && typeof $response.body === 'string' ? $response.body : '',
      request: typeof $request !== 'undefined' && $request ? $request : {},
      now: function () { return Date.now(); },
      random: function () { return Math.random(); },
      prefs: {
        get: function (key) { return $prefs.valueForKey(key); },
        set: function (value, key) { return value === null ? $prefs.removeValueForKey(key) : $prefs.setValueForKey(value, key); },
        remove: function (key) { return $prefs.removeValueForKey(key); },
      },
      notify: function (title, subtitle, message) { $notify(title, subtitle, message); },
      log: function (message) { console.log(message); },
      done: function (value) { $done(value); },
    };
  }

  if (typeof $done !== 'undefined' && typeof $response !== 'undefined') main(qxRuntime());
})(typeof globalThis !== 'undefined' ? globalThis : this);

/* Quantumult X JD local report, lifecycle, and CSV exporter. */
(function (root) {
  'use strict';

  var PREF_KEY = 'com.bolon.jd.qx.report-state.v1';
  var BASE_URL = 'https://jd-products.invalid';
  var HTML_HEADERS = {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
    'X-Content-Type-Options': 'nosniff',
  };

  function api() {
    if (root && root.JdCaptureV1) return root.JdCaptureV1;
    if (typeof require === 'function') return require('./jd-capture-v1.js');
    throw new Error('JD state module unavailable');
  }

  function escapeHtml(value) {
    return String(value == null ? '' : value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function formatPrice(fen) {
    return Number(fen || 0) > 0 ? '¥' + (Number(fen) / 100).toFixed(2) : '价格未知';
  }

  function priceText(item) {
    if (item.priceChange === 'first') return '首次观察';
    if (item.priceChange === 'down') return '下降 ' + formatPrice(Math.abs(item.deltaFen));
    if (item.priceChange === 'up') return '上涨 ' + formatPrice(Math.abs(item.deltaFen));
    if (item.priceChange === 'same') return '价格未变';
    return '价格未知';
  }

  function renderHtml(report, message) {
    report = report || api().buildPreview(api().emptyState(), { now: Date.now() });
    var rows = '';
    var items = report.groups && report.groups.observed || [];
    for (var i = 0; i < items.length; i += 1) {
      var item = items[i];
      rows += '<tr><td>' + (i + 1) + '</td><td><a href="https://item.jd.com/' + escapeHtml(item.id) + '.html">' + escapeHtml(item.name) + '</a><small>' + escapeHtml(item.spec || '') + '</small></td><td>' + escapeHtml(formatPrice(item.priceFen)) + '</td><td>' + escapeHtml(priceText(item)) + '</td><td>' + escapeHtml(item.shopName || '') + '</td><td>' + escapeHtml(item.source || '') + '</td></tr>';
    }
    if (!rows) rows = '<tr><td colspan="6" class="empty">当前轮还没有抓到商品。请先开始新一轮，再在京东 App 搜索或浏览商品。</td></tr>';
    var status = report.status === 'active' ? '采集中' : (report.status === 'finished' ? '已完成' : '空闲');
    var summary = report.summary || { total: 0, firstObserved: 0, priceDown: 0, priceUp: 0, priceSame: 0, historyCount: 0 };
    return '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>京东商品抓包</title><style>' +
      ':root{color-scheme:light dark;--bg:#f5f6f8;--card:#fff;--text:#182230;--muted:#667085;--red:#e1251b;--line:#e4e7ec}*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:14px -apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif}.wrap{max-width:1100px;margin:auto;padding:14px}.hero{background:linear-gradient(135deg,#c81623,#f04438);color:#fff;border-radius:18px;padding:18px}.actions{display:flex;gap:8px;flex-wrap:wrap;margin:14px 0}.actions a{background:#fff;color:#c81623;text-decoration:none;padding:9px 13px;border-radius:10px;font-weight:700}.metrics{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:7px}.metric{background:#ffffff22;border:1px solid #ffffff35;border-radius:10px;padding:9px}.metric b{display:block;font-size:20px}.notice{background:#fff3cd;color:#664d03;border-radius:12px;padding:10px;margin-top:12px}section{background:var(--card);border-radius:15px;padding:14px;margin-top:12px}.table{overflow:auto}table{width:100%;min-width:800px;border-collapse:collapse}th,td{padding:9px;border-bottom:1px solid var(--line);text-align:left;vertical-align:top}a{color:var(--red)}small{display:block;color:var(--muted);margin-top:3px}.empty{text-align:center;color:var(--muted)}@media(max-width:700px){.metrics{grid-template-columns:repeat(2,1fr)}}@media(prefers-color-scheme:dark){:root{--bg:#0b1020;--card:#151b2d;--text:#eef2ff;--muted:#a1acc2;--line:#2b3448}}</style></head><body><main class="wrap"><header class="hero"><h1>🛒 京东商品抓包 · ' + status + '</h1><p>只保存商品字段；固定银行协议不保存 Cookie、账号、请求头或完整响应。</p><div class="actions"><a href="' + BASE_URL + '/start">开始新一轮</a><a href="' + BASE_URL + '/report">刷新预览</a><a href="' + BASE_URL + '/export">导出</a><a href="' + BASE_URL + '/finish">完成/重试完成</a></div><div class="metrics"><div class="metric"><b>' + summary.total + '</b>本轮商品</div><div class="metric"><b>' + summary.firstObserved + '</b>首次观察</div><div class="metric"><b>' + summary.priceDown + '</b>降价</div><div class="metric"><b>' + summary.priceUp + '</b>涨价</div><div class="metric"><b>' + summary.priceSame + '</b>价格未变</div><div class="metric"><b>' + summary.historyCount + '</b>历史商品</div></div></header>' +
      (message ? '<div class="notice">' + escapeHtml(message) + '</div>' : '') + '<section><div class="table"><table><thead><tr><th>#</th><th>商品</th><th>价格</th><th>变化</th><th>店铺</th><th>来源</th></tr></thead><tbody>' + rows + '</tbody></table></div></section></main></body></html>';
  }

  function csvCell(value) {
    var text = String(value == null ? '' : value);
    if (typeof value === 'string' && /^[\s\u0000-\u001f\u007f]*[=+\-@]/.test(text)) text = "'" + text;
    return '"' + text.replace(/"/g, '""') + '"';
  }

  function csvTime(value) {
    if (!Number(value || 0)) return '';
    try { return new Date(Number(value)).toLocaleString('zh-CN', { hour12: false }); } catch (_) { return String(value); }
  }

  function csvPrice(fen) {
    return Number(fen || 0) > 0 ? (Number(fen) / 100).toFixed(2) : '';
  }

  function renderCsv(items, emptyMessage) {
    var rows = [['序号', '商品ID', '商品名称', '规格', '当前价格', '上次价格', '涨跌金额（-降/+涨）', '价格状态', '店铺', '来源接口', '商品链接', '图片链接', '观察时间']];
    if (!items.length && emptyMessage) rows.push(['', '', emptyMessage, '', '', '', '', '', '', '', '', '', '']);
    for (var i = 0; i < items.length; i += 1) {
      var item = items[i];
      rows.push([i + 1, item.id, item.name, item.spec || '', csvPrice(item.priceFen), csvPrice(item.previousPriceFen), item.priceChange === 'first' || item.priceChange === 'unknown' ? '' : Number(item.deltaFen || 0) / 100, priceText(item), item.shopName || '', item.source || '', 'https://item.jd.com/' + item.id + '.html', item.imageUrl || '', csvTime(item.seenAt)]);
    }
    return '\uFEFF' + rows.map(function (row) { return row.map(csvCell).join(','); }).join('\r\n') + '\r\n';
  }

  function currentItems(state, now) {
    return api().buildPreview(state, { now: now }).groups.observed;
  }

  function lastItems(state) {
    var last = state.lastFinished;
    var items = [];
    if (!last || !Array.isArray(last.order)) return items;
    for (var i = 0; i < last.order.length; i += 1) {
      var history = state.history[last.order[i]];
      if (!history) continue;
      var comparison = Array.isArray(last.comparisons) && Array.isArray(last.comparisons[i]) ? last.comparisons[i] : [];
      var observed = comparison.length >= 3 ? Number(comparison[2] || 0) : Number(history.lastObservedPriceFen || 0);
      items.push({
        id: history.id, name: history.name, spec: history.spec || '', priceFen: observed,
        previousPriceFen: Number(comparison[0] || history.previousValidPriceFen || 0),
        deltaFen: observed && Number(comparison[0] || 0) ? observed - Number(comparison[0]) : 0,
        priceChange: String(comparison[1] || history.lastPriceChange || 'unknown'), shopName: history.shopName || '',
        source: history.source || '', imageUrl: history.imageUrl || '', seenAt: Number(history.lastSeenAt || 0),
      });
    }
    return items;
  }

  function historyItems(state) {
    return Object.keys(state.history || {}).map(function (id) {
      var item = state.history[id];
      return {
        id: item.id, name: item.name, spec: item.spec || '', priceFen: Number(item.lastValidPriceFen || 0),
        previousPriceFen: Number(item.previousValidPriceFen || 0), deltaFen: Number(item.lastDeltaFen || 0),
        priceChange: String(item.lastPriceChange || 'unknown'), shopName: item.shopName || '', source: item.source || '',
        imageUrl: item.imageUrl || '', seenAt: Number(item.lastSeenAt || 0),
      };
    });
  }

  function csvResponse(items, now, emptyMessage) {
    var date = new Date(Number(now || Date.now()));
    function pad(value) { return String(value).padStart(2, '0'); }
    var filename = 'jd-products-' + date.getFullYear() + pad(date.getMonth() + 1) + pad(date.getDate()) + '-' + pad(date.getHours()) + pad(date.getMinutes()) + pad(date.getSeconds()) + '.csv';
    return { status: 'HTTP/1.1 200 OK', headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="' + filename + '"', 'Cache-Control': 'no-store' }, body: renderCsv(items, emptyMessage) };
  }

  function response(body) {
    return { status: 'HTTP/1.1 200 OK', headers: HTML_HEADERS, body: body };
  }

  function exportPage() {
    return '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>京东 CSV 导出</title><style>body{font:15px -apple-system,"PingFang SC";max-width:640px;margin:auto;padding:20px;background:#f5f6f8}.card{display:block;width:100%;border:0;text-align:left;background:#fff;border-radius:14px;padding:16px;margin:10px 0;font:inherit}.card b{display:block;color:#c81623;font-size:17px}#status{min-height:24px;color:#667085}</style></head><body><h1>选择导出内容</h1><button class="card" data-url="' + BASE_URL + '/export-current.csv"><b>当前轮</b>正在采集的商品</button><button class="card" data-url="' + BASE_URL + '/export-last.csv"><b>最近完成轮</b>最近一次完成轮次</button><button class="card" data-url="' + BASE_URL + '/export-history.csv"><b>全部历史商品</b>每件历史商品一行</button><div id="status"></div><a href="' + BASE_URL + '/report">返回</a><script>(function(){var s=document.getElementById("status");function f(v){var m=String(v||"").match(/filename="?([^";]+)"?/i);return m?m[1]:"jd-products.csv"}function d(b){var u=b.getAttribute("data-url");b.disabled=true;s.textContent="正在生成 CSV…";fetch(u,{cache:"no-store"}).then(function(r){if(!r.ok)throw new Error("HTTP "+r.status);return r.blob().then(function(x){return{x:x,n:f(r.headers.get("Content-Disposition"))}})}).then(function(o){var v=URL.createObjectURL(o.x),a=document.createElement("a");a.href=v;a.download=o.n;a.style.display="none";document.body.appendChild(a);a.click();a.remove();setTimeout(function(){URL.revokeObjectURL(v)},30000);s.textContent="CSV 已生成。"}).catch(function(){s.textContent="自动保存失败，已使用兼容方式打开。";window.location.href=u}).then(function(){b.disabled=false})}var bs=document.querySelectorAll("button[data-url]");for(var i=0;i<bs.length;i+=1)bs[i].addEventListener("click",function(){d(this)})})();</script></body></html>';
  }

  function writeVerified(prefs, value, key) {
    try {
      return prefs.set(value, key) !== false && String(prefs.get(key) || '') === String(value);
    } catch (_) {
      return false;
    }
  }

  function stateAndControl(runtime) {
    var rawState;
    var rawControl;
    try {
      rawState = runtime.prefs.get(PREF_KEY);
      rawControl = runtime.prefs.get(api().CONTROL_KEY);
    } catch (_) {
      return { error: '读取本地状态失败。' };
    }
    var state = api().parseStateRecord(rawState);
    var control = api().safeControl(rawControl);
    if (!state) return { error: '持久状态损坏，需要人工恢复后再继续。', rawState: rawState, rawControl: rawControl };
    if (rawControl != null && String(rawControl) !== '' && !control) return { error: '控制记录损坏，需要人工恢复后再继续。', state: state, rawState: rawState, rawControl: rawControl };
    return { state: state, control: control, rawState: rawState, rawControl: rawControl };
  }

  function identityStateMatches(state, control) {
    if (!state || !control || !api().sameIdentity(state, control)) return false;
    if (control.phase === 'open' || control.phase === 'starting') return Boolean(state.active && api().sameIdentity(state.active, control));
    if (control.phase === 'closing') {
      var activeMatches = state.active && api().sameIdentity(state.active, control);
      var committedMatches = !state.active && state.lastFinished && api().sameIdentity(state.lastFinished, control) && state.lastFinished.commitId === control.commitId;
      return Boolean(activeMatches || committedMatches);
    }
    return Boolean(!state.active && state.lastFinished && api().sameIdentity(state.lastFinished, control) && state.lastFinished.commitId === control.commitId);
  }

  function hydrateSnapshot(snapshot, runtime) {
    if (snapshot.error || !snapshot.control) return snapshot;
    if (!identityStateMatches(snapshot.state, snapshot.control)) return { error: '控制记录与持久状态不一致，需要显式恢复，脚本不会猜测。', state: snapshot.state, control: snapshot.control };
    if (snapshot.control.phase === 'open' || (snapshot.control.phase === 'closing' && snapshot.state.active)) {
      try {
        var slots = api().readBankSnapshot(runtime.prefs, snapshot.control);
        snapshot.state = api().applyEvents(snapshot.state, snapshot.control, api().decodeCaptureEvents(slots, snapshot.control), { startedAt: snapshot.control.startedAt });
      } catch (_) {
        return { error: '读取固定事件银行失败，请重试。', state: snapshot.state, control: snapshot.control };
      }
    }
    return snapshot;
  }

  function reportFor(snapshot, now) {
    var state = snapshot && snapshot.state ? snapshot.state : api().emptyState();
    return api().buildPreview(state, { now: now });
  }

  function operationId(runtime, prefix, now, identity) {
    var random = runtime.random || Math.random;
    return prefix + '-' + api().fingerprint([now, identity, random(), random()].join('\u0000'));
  }

  function start(runtime, snapshot, url, now) {
    if (snapshot.error) return response(renderHtml(reportFor(snapshot, now), snapshot.error));
    var hydrated = hydrateSnapshot(snapshot, runtime);
    if (hydrated.error) return response(renderHtml(reportFor(hydrated, now), hydrated.error));
    if (snapshot.control && (snapshot.control.phase === 'starting' || snapshot.control.phase === 'closing')) return response(renderHtml(reportFor(hydrated, now), '检测到中断的 ' + snapshot.control.phase + ' 阶段；无法开始新一轮，请先显式恢复或完成当前操作。'));
    if (snapshot.control && snapshot.control.phase === 'open' && hydrated.state.active && hydrated.state.active.order.length && url.indexOf('confirmed=1') === -1) {
      return response(renderHtml(reportFor(hydrated, now), '当前轮已有商品。确认丢弃当前轮请打开 ' + BASE_URL + '/start?confirmed=1；已完成历史不会删除。'));
    }

    var generation = Math.max(Number(snapshot.state.generation || 0), Number(snapshot.control && snapshot.control.generation || 0)) + 1;
    var bank = (generation - 1) % api().BANK_COUNT;
    var roundId = operationId(runtime, 'round', now, generation + ':' + bank);
    var opId = operationId(runtime, 'start', now, roundId);
    var starting = api().makeControl({ phase: 'starting', generation: generation, roundId: roundId, bank: bank, operationId: opId, startedAt: now });
    var startingRaw = JSON.stringify(starting);
    if (!writeVerified(runtime.prefs, startingRaw, api().CONTROL_KEY)) return response(renderHtml(reportFor(hydrated, now), '开始失败：无法写入并验证 starting 控制记录。未恢复任何旧快照。'));

    for (var index = 0; index < api().SLOT_COUNT; index += 1) {
      var key = api().slotKey(bank, index);
      var removed = false;
      try { removed = api().prefRemove(runtime.prefs, key) !== false && (runtime.prefs.get(key) == null || String(runtime.prefs.get(key)) === ''); } catch (_) { removed = false; }
      if (!removed) return response(renderHtml(reportFor(hydrated, now), '开始失败：目标银行清理或空值验证失败；starting 状态保留供显式恢复。'));
    }

    var state = api().startActive(snapshot.state, { generation: generation, roundId: roundId, bank: bank, now: now });
    var stateRaw = api().serializedState(state, now, true, '');
    if (!writeVerified(runtime.prefs, stateRaw, PREF_KEY)) return response(renderHtml(reportFor(hydrated, now), '开始失败：空活动状态未确认写入；starting 状态保留供显式恢复。'));
    if (String(runtime.prefs.get(api().CONTROL_KEY) || '') !== startingRaw) return response(renderHtml(reportFor(hydrated, now), '开始失败：starting 所有权已变化，未覆盖较新的控制记录。'));

    var open = api().makeControl({ phase: 'open', generation: generation, roundId: roundId, bank: bank, operationId: opId, startedAt: now });
    var openRaw = JSON.stringify(open);
    if (!writeVerified(runtime.prefs, openRaw, api().CONTROL_KEY)) return response(renderHtml(api().buildPreview(state, { now: now }), '开始失败：无法发布并验证 open 控制记录；请显式恢复。'));
    return response(renderHtml(api().buildPreview(state, { now: now }), '已开始新一轮。固定银行 ' + bank + '，代次 ' + generation + '。'));
  }

  function cleanupCommittedBank(prefs, control) {
    for (var index = 0; index < api().SLOT_COUNT; index += 1) {
      try { api().prefRemove(prefs, api().slotKey(control.bank, index)); } catch (_) { /* committed report remains valid */ }
    }
  }

  function publishFinishedControl(runtime, closing, now) {
    var finishedControl = api().makeControl({
      phase: 'finished', generation: closing.generation, roundId: closing.roundId, bank: closing.bank,
      operationId: closing.operationId, startedAt: closing.startedAt, closingAt: closing.closingAt,
      committedAt: now, commitId: closing.commitId,
    });
    var raw = JSON.stringify(finishedControl);
    return { ok: writeVerified(runtime.prefs, raw, api().CONTROL_KEY), control: finishedControl };
  }

  function finish(runtime, snapshot, now) {
    if (snapshot.error) return response(renderHtml(reportFor(snapshot, now), snapshot.error));
    var control = snapshot.control;
    if (!control) return response(renderHtml(reportFor(snapshot, now), '没有活动采集轮次。'));
    if (!identityStateMatches(snapshot.state, control)) return response(renderHtml(reportFor(snapshot, now), '控制记录与持久状态不一致，需要显式恢复，无法完成。'));
    if (control.phase === 'starting') return response(renderHtml(reportFor(snapshot, now), '检测到中断的 starting 阶段，需要显式恢复，无法完成。'));
    if (control.phase === 'finished') return response(renderHtml(reportFor(snapshot, now), '本轮已经完成；重复完成不会再次更新历史。'));

    if (control.phase === 'open') {
      var closeOp = operationId(runtime, 'close', now, control.roundId);
      var commitId = 'commit-' + api().fingerprint([control.generation, control.roundId, control.bank, closeOp].join('\u0000'));
      var closing = api().makeControl({
        phase: 'closing', generation: control.generation, roundId: control.roundId, bank: control.bank,
        operationId: closeOp, startedAt: control.startedAt, closingAt: now, commitId: commitId,
      });
      var closingRaw = JSON.stringify(closing);
      if (!writeVerified(runtime.prefs, closingRaw, api().CONTROL_KEY)) return response(renderHtml(reportFor(snapshot, now), '完成失败：无法写入并验证 closing 控制记录。'));
      return response(renderHtml(reportFor(hydrateSnapshot({ state: snapshot.state, control: closing }, runtime), now), '本轮正在关闭。请等待 2 秒静默期后点击“完成/重试完成”进行 finalize。'));
    }

    var exactClosingRaw = String(snapshot.rawControl || '');
    if (now - control.closingAt < api().CLOSE_GRACE_MS) return response(renderHtml(reportFor(snapshot, now), '2 秒静默期尚未结束，请稍后重试 finalize。'));

    if (!snapshot.state.active && snapshot.state.lastFinished && snapshot.state.lastFinished.commitId === control.commitId) {
      if (String(runtime.prefs.get(api().CONTROL_KEY) || '') !== exactClosingRaw) return response(renderHtml(reportFor(snapshot, now), '修复失败：closing 所有权已变化。'));
      var repaired = publishFinishedControl(runtime, control, now);
      if (!repaired.ok) return response(renderHtml(reportFor(snapshot, now), '历史状态已提交，但 finished 控制记录仍未修复；请重试。'));
      cleanupCommittedBank(runtime.prefs, repaired.control);
      return response(renderHtml(reportFor(snapshot, now), '本轮已完成；finished 控制记录已修复，历史未重复更新。'));
    }

    var scanOne;
    var scanTwo;
    try {
      scanOne = api().readBankSnapshot(runtime.prefs, control);
      if (String(runtime.prefs.get(api().CONTROL_KEY) || '') !== exactClosingRaw) return response(renderHtml(reportFor(snapshot, now), '完成失败：第一次扫描后 closing 所有权已变化。'));
      scanTwo = api().readBankSnapshot(runtime.prefs, control);
      if (String(runtime.prefs.get(api().CONTROL_KEY) || '') !== exactClosingRaw) return response(renderHtml(reportFor(snapshot, now), '完成失败：第二次扫描后 closing 所有权已变化。'));
    } catch (_) {
      return response(renderHtml(reportFor(snapshot, now), '完成失败：固定银行扫描失败，请重试。'));
    }
    if (api().rawSlotDigest(scanOne) !== api().rawSlotDigest(scanTwo)) return response(renderHtml(reportFor(snapshot, now), '两次扫描内容发生变化，尚未稳定；未提交历史，请重试 finalize。'));

    var events = api().decodeCaptureEvents(scanTwo, control);
    var collected = api().applyEvents(snapshot.state, control, events, { startedAt: control.startedAt });
    var finished = api().finishActive(collected, { now: now, commitId: control.commitId });
    var stateRaw = api().serializedState(finished.state, now, true, '');
    if (!writeVerified(runtime.prefs, stateRaw, PREF_KEY)) return response(renderHtml(reportFor(snapshot, now), '完成失败：持久 finished 状态未确认写入。'));
    if (String(runtime.prefs.get(api().CONTROL_KEY) || '') !== exactClosingRaw) return response(renderHtml(finished.report, '状态已写入，但 closing 所有权已变化；未覆盖较新的控制记录。'));
    var published = publishFinishedControl(runtime, control, now);
    if (!published.ok) return response(renderHtml(finished.report, '历史状态已提交，但 finished 控制写入失败；请重试以修复控制记录，历史不会重复更新。'));
    cleanupCommittedBank(runtime.prefs, published.control);
    return response(renderHtml(finished.report, '本轮已完成并更新历史。事件槽清理仅为尽力操作，不影响已提交报告。'));
  }

  function handleRequest(request, runtime) {
    var now = runtime.now ? runtime.now() : Date.now();
    var url = String(request && request.url || '');
    var pathMatch = url.split('?')[0].match(/\/([^/]+)$/);
    var route = pathMatch ? '/' + pathMatch[1] : '/report';
    if (route === '/export') return response(exportPage());

    var snapshot = stateAndControl(runtime);
    var hydrated = hydrateSnapshot(snapshot, runtime);
    if (route === '/export-current.csv') return csvResponse(currentItems(hydrated.state || api().emptyState(), now), now, hydrated.error || '无当前轮数据');
    if (route === '/export-last.csv') return csvResponse(lastItems(hydrated.state || api().emptyState()), now, hydrated.error || '无最近完成轮数据');
    if (route === '/export-history.csv') return csvResponse(historyItems(hydrated.state || api().emptyState()), now, hydrated.error || '无历史商品数据');
    if (route === '/start') return start(runtime, snapshot, url, now);
    if (route === '/finish') return finish(runtime, snapshot, now);
    return response(renderHtml(reportFor(hydrated, now), hydrated.error || '这是只读预览，刷新不会修改数据。'));
  }

  var exported = { PREF_KEY: PREF_KEY, BASE_URL: BASE_URL, handleRequest: handleRequest, renderHtml: renderHtml, renderCsv: renderCsv };
  if (typeof module !== 'undefined' && module.exports) module.exports = exported;
  if (typeof $done !== 'undefined' && typeof $request !== 'undefined' && typeof $response === 'undefined') {
    try {
      $done(handleRequest($request, {
        now: function () { return Date.now(); },
        random: function () { return Math.random(); },
        prefs: {
          get: function (key) { return $prefs.valueForKey(key); },
          set: function (value, key) { return value === null ? $prefs.removeValueForKey(key) : $prefs.setValueForKey(value, key); },
          remove: function (key) { return $prefs.removeValueForKey(key); },
        },
      }));
    } catch (error) {
      $done({ status: 'HTTP/1.1 500 Internal Server Error', headers: { 'Content-Type': 'text/plain; charset=utf-8' }, body: 'JD 本地报告失败：' + String(error && error.message ? error.message : error) });
    }
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
