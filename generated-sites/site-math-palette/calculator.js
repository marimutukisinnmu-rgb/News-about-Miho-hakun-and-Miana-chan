(() => {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const termsEl = $("terms");
  const MAX_TERMS = 20;
  const MAX_UNLIMITED_DISPLAY_DIGITS = 10000;
  const MAX_POWER_DIGITS = 12000;

  const operationHints = {
    add: "作成したすべての項を足し合わせます。",
    sub: "第1項から第2項以降を左から順番に引きます。",
    mul: "作成したすべての項を掛け合わせます。",
    div: "第1項を第2項以降で左から順番に割ります。割り切れない場合は表示精度で丸めます。",
    pow: "2項必要です。第1項を底、第2項を指数として計算します。",
    fact: "各項をそれぞれ階乗にして、項ごとの結果を表示します。入力は0以上の整数にしてください。",
    tetra: "2項必要です。第1項を底、第2項を高さとしてテトレーションを計算します。",
    pyth: "2項必要です。直角をはさむ2辺を入力し、斜辺を計算します。",
    sqrt: "各項の平方根を個別に表示します。負の数は実数の範囲では計算できません。"
  };

  function showError(message) {
    const output = $("output");
    output.replaceChildren();
    const error = document.createElement("p");
    error.className = "error-message";
    error.textContent = message;
    output.append(error);
  }

  function makeTerms() {
    const count = Number($("termCount").value);
    if (!Number.isInteger(count) || count < 1 || count > MAX_TERMS) {
      showError(`項数は1〜${MAX_TERMS}の整数で指定してください。`);
      return;
    }

    termsEl.replaceChildren();
    for (let i = 1; i <= count; i += 1) {
      const card = document.createElement("div");
      card.className = "term-card";
      const label = document.createElement("label");
      const input = document.createElement("input");
      const id = `term${i}`;
      label.htmlFor = id;
      label.textContent = `第${i}項`;
      input.id = id;
      input.type = "text";
      input.inputMode = "decimal";
      input.autocomplete = "off";
      input.spellcheck = false;
      input.placeholder = "数値を入力";
      input.setAttribute("aria-label", `第${i}項の数値`);
      card.append(label, input);
      termsEl.append(card);
    }
    const placeholder = document.createElement("p");
    placeholder.className = "result-placeholder";
    placeholder.textContent = "項を入力して「計算する」を押してください。";
    $("output").replaceChildren(placeholder);
  }

  function gcd(a, b) {
    a = a < 0n ? -a : a;
    b = b < 0n ? -b : b;
    while (b !== 0n) [a, b] = [b, a % b];
    return a || 1n;
  }

  function rational(numerator, denominator = 1n) {
    if (denominator === 0n) throw new Error("0で割ることはできません。");
    if (denominator < 0n) {
      numerator = -numerator;
      denominator = -denominator;
    }
    const divisor = gcd(numerator, denominator);
    return { n: numerator / divisor, d: denominator / divisor };
  }

  function parseDecimal(value, limited) {
    let source = value.trim();
    if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(source)) {
      throw new Error(`「${source}」は正しい数値ではありません。`);
    }
    const negative = source.startsWith("-");
    if (source.startsWith("-") || source.startsWith("+")) source = source.slice(1);
    let [whole, fraction = ""] = source.split(".");
    if (whole === "") whole = "0";
    const digitCount = whole.length + fraction.length;
    if (limited && digitCount > 100) {
      throw new Error("100桁制限がONです。整数部分と小数部分の合計を100桁以内にしてください。");
    }
    if (!limited && digitCount > MAX_UNLIMITED_DISPLAY_DIGITS) {
      throw new Error(`計算負荷を抑えるため、入力は${MAX_UNLIMITED_DISPLAY_DIGITS.toLocaleString("ja-JP")}桁以内にしてください。`);
    }
    const digits = (whole + fraction).replace(/^0+(?=\d)/, "") || "0";
    const numerator = BigInt(digits) * (negative ? -1n : 1n);
    return rational(numerator, 10n ** BigInt(fraction.length));
  }

  function add(a, b) { return rational(a.n * b.d + b.n * a.d, a.d * b.d); }
  function subtract(a, b) { return rational(a.n * b.d - b.n * a.d, a.d * b.d); }
  function multiply(a, b) { return rational(a.n * b.n, a.d * b.d); }
  function divide(a, b) {
    if (b.n === 0n) throw new Error("0で割ることはできません。");
    return rational(a.n * b.d, a.d * b.n);
  }

  function powBigInt(base, exponent) {
    if (exponent < 0n) throw new Error("内部エラー：指数は0以上で指定してください。");
    let result = 1n;
    let factor = base;
    let power = exponent;
    while (power > 0n) {
      if (power & 1n) result *= factor;
      power >>= 1n;
      if (power > 0n) factor *= factor;
      if (result.toString().length > MAX_POWER_DIGITS || factor.toString().length > MAX_POWER_DIGITS) {
        throw new Error("計算結果が大きすぎます。指数を小さくしてください。");
      }
    }
    return result;
  }

  function isInteger(value) { return value.d === 1n; }
  function requireInteger(value, label) {
    if (!isInteger(value)) throw new Error(`${label}には整数を入力してください。`);
    return value.n;
  }

  function factorial(value) {
    if (value < 0n) throw new Error("階乗は0以上の整数を入力してください。");
    if (value > 5000n) throw new Error("計算負荷を抑えるため、階乗は5000以下にしてください。");
    let result = 1n;
    for (let i = 2n; i <= value; i += 1n) result *= i;
    return rational(result);
  }

  function integerSquareRoot(value) {
    if (value < 0n) throw new Error("負の数の平方根は実数では計算できません。");
    if (value < 2n) return value;
    let estimate = 1n << BigInt(Math.ceil(value.toString(2).length / 2));
    while (true) {
      const next = (estimate + value / estimate) >> 1n;
      if (next >= estimate) return estimate;
      estimate = next;
    }
  }

  function precisionDigits() {
    return $("limitDigits").checked ? 100 : MAX_UNLIMITED_DISPLAY_DIGITS;
  }

  function formatRational(value, requestedDigits = precisionDigits()) {
    if (value.n === 0n) return "0";
    const negative = value.n < 0n;
    const numerator = negative ? -value.n : value.n;
    const integer = numerator / value.d;
    const integerText = integer.toString();
    if ($("limitDigits").checked && integerText.length > 100) {
      throw new Error("計算結果の整数部分が100桁を超えました。100桁制限をOFFにしてください。");
    }
    const places = Math.max(0, requestedDigits - integerText.length);

    if (places === 0) {
      let rounded = integer;
      if ((numerator % value.d) * 2n >= value.d) rounded += 1n;
      if ($("limitDigits").checked && rounded.toString().length > 100) {
        throw new Error("四捨五入すると計算結果が100桁を超えます。100桁制限をOFFにしてください。");
      }
      return (negative ? "-" : "") + rounded.toString();
    }

    const scale = 10n ** BigInt(places);
    const scaledNumerator = numerator * scale;
    let rounded = scaledNumerator / value.d;
    const remainder = scaledNumerator % value.d;
    if (remainder * 2n >= value.d) rounded += 1n;

    const whole = (rounded / scale).toString();
    const fraction = (rounded % scale).toString().padStart(places, "0").replace(/0+$/, "");
    if ($("limitDigits").checked && whole.length > 100) {
      throw new Error("四捨五入すると計算結果が100桁を超えます。100桁制限をOFFにしてください。");
    }
    return (negative ? "-" : "") + whole + (fraction ? `.${fraction}` : "");
  }

  function squareRoot(value) {
    if (value.n < 0n) throw new Error("負の数の平方根は実数では計算できません。");
    if (value.n === 0n) return "0";
    const integerPart = integerSquareRoot(value.n / value.d);
    const integerDigits = integerPart.toString().length;
    if ($("limitDigits").checked && integerDigits > 100) {
      throw new Error("平方根の整数部分が100桁を超えました。100桁制限をOFFにしてください。");
    }
    const places = Math.max(0, precisionDigits() - integerDigits);
    const scale = 10n ** BigInt(places);
    const scaledSquare = (value.n * scale * scale) / value.d;
    let root = integerSquareRoot(scaledSquare);
    const left = 4n * value.n * scale * scale;
    const midpoint = 2n * root + 1n;
    const right = value.d * midpoint * midpoint;
    if (left >= right) root += 1n;
    const whole = (root / scale).toString();
    const fraction = (root % scale).toString().padStart(places, "0").replace(/0+$/, "");
    return whole + (fraction ? `.${fraction}` : "");
  }

  function parseInputs() {
    const inputs = [...termsEl.querySelectorAll("input")];
    if (inputs.length === 0) throw new Error("先に「項を作る」を押してください。");
    const limited = $("limitDigits").checked;
    return inputs.map((input, index) => {
      if (!input.value.trim()) throw new Error(`第${index + 1}項が未入力です。`);
      return parseDecimal(input.value, limited);
    });
  }

  function showResult(value, detail) {
    const output = $("output");
    output.replaceChildren();
    const title = document.createElement("p");
    title.className = "result-title";
    title.textContent = "計算結果";
    const result = document.createElement("p");
    result.className = "result-value";
    result.textContent = value;
    output.append(title, result);
    if (detail) {
      const description = document.createElement("p");
      description.className = "result-detail";
      description.textContent = detail;
      output.append(description);
    }
  }

  function calculate() {
    try {
      const values = parseInputs();
      const operation = $("operation").value;
      let result;
      let detail = "";

      if (["add", "sub", "mul", "div"].includes(operation)) {
        let current = values[0];
        for (let i = 1; i < values.length; i += 1) {
          if (operation === "add") current = add(current, values[i]);
          if (operation === "sub") current = subtract(current, values[i]);
          if (operation === "mul") current = multiply(current, values[i]);
          if (operation === "div") current = divide(current, values[i]);
        }
        result = formatRational(current);
        detail = operation === "add" ? "すべての項を加算しました。" :
          operation === "sub" ? "第1項から左から順番に減算しました。" :
          operation === "mul" ? "すべての項を乗算しました。" : "第1項から左から順番に除算しました。";
      } else if (operation === "pow") {
        if (values.length !== 2) throw new Error("累乗は項を2つ作ってください（底、指数）。");
        const exponent = requireInteger(values[1], "指数");
        if (exponent < 0n) {
          if (values[0].n === 0n) throw new Error("0の負の累乗は計算できません。");
          const positivePower = -exponent;
          result = formatRational(rational(powBigInt(values[0].d, positivePower), powBigInt(values[0].n, positivePower)));
        } else if (isInteger(values[0])) {
          result = formatRational(rational(powBigInt(values[0].n, exponent)));
        } else {
          if (exponent > 1000n) throw new Error("小数の底の指数は計算負荷を抑えるため1000以下にしてください。");
          let current = rational(1n);
          for (let i = 0n; i < exponent; i += 1n) current = multiply(current, values[0]);
          result = formatRational(current);
        }
        detail = "第1項を底、第2項を整数の指数として計算しました。";
      } else if (operation === "fact") {
        result = values.map((value, index) => `${index + 1}項目: ${formatRational(factorial(requireInteger(value, `第${index + 1}項`)))}`).join("\n");
        detail = "各項の階乗を個別に計算しました。";
      } else if (operation === "sqrt") {
        result = values.map((value, index) => `${index + 1}項目: √(${formatRational(value)}) = ${squareRoot(value)}`).join("\n");
        detail = "各項の平方根を個別に計算しました。小数表示は設定された精度で丸めています。";
      } else if (operation === "pyth") {
        if (values.length !== 2) throw new Error("三平方の定理は項を2つ作ってください（直角をはさむ2辺）。");
        if (values[0].n < 0n || values[1].n < 0n) throw new Error("辺の長さには0以上の数値を入力してください。");
        const sumOfSquares = add(multiply(values[0], values[0]), multiply(values[1], values[1]));
        result = squareRoot(sumOfSquares);
        detail = `斜辺 c = √(a² + b²)\na = ${formatRational(values[0])}, b = ${formatRational(values[1])}`;
      } else if (operation === "tetra") {
        if (values.length !== 2) throw new Error("テトレーションは項を2つ作ってください（底、高さ）。");
        const base = requireInteger(values[0], "底");
        const height = requireInteger(values[1], "高さ");
        if (base < 1n || base > 5n) throw new Error("テトレーションの底は1〜5の整数にしてください。");
        if (height < 1n || height > 4n) throw new Error("計算負荷を抑えるため、高さは1〜4にしてください。");
        let tower = base;
        for (let level = 1n; level < height; level += 1n) {
          if (tower > 10000n) throw new Error("計算結果が大きくなりすぎます。");
          tower = powBigInt(base, tower);
        }
        result = formatRational(rational(tower));
        detail = `${base.toString()} を高さ ${height.toString()} でテトレーションしました。`;
      } else {
        throw new Error("演算の種類を認識できませんでした。");
      }

      showResult(result, detail);
    } catch (error) {
      showError(error instanceof Error ? error.message : String(error));
    }
  }

  function updateOperationHint() {
    const operation = $("operation").value;
    $("operationHint").textContent = operationHints[operation] || "演算を選択してください。";
  }

  $("makeTerms").addEventListener("click", makeTerms);
  $("calculate").addEventListener("click", calculate);
  $("operation").addEventListener("change", updateOperationHint);
  $("limitDigits").addEventListener("change", () => {
    $("limitState").textContent = $("limitDigits").checked ? "ON" : "OFF";
  });

  updateOperationHint();
  makeTerms();
})();