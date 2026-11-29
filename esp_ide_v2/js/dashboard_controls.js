/* Shared numeric rules for the slider, direct entry and step buttons. */
export function displayNumber(point, value) {
  const number=Number(value);
  if(!Number.isFinite(number))return '–';
  const decimals=point.kind==='i'?0:Number.isInteger(point.decimals)?Math.max(0,Math.min(8,point.decimals)):2;
  const text=number.toFixed(decimals);
  return Number(text)===0 && text.startsWith('-')?text.slice(1):text;
}

export function sliderValue(point, value) {
  if (value === '' || !Number.isFinite(Number(value))) throw Error('number');
  const {min, max, step} = point;
  const last = Math.floor((max - min) / step + 1e-9);
  const index = Math.max(0, Math.min(last, Math.round((Number(value) - min) / step)));
  return Number((min + index * step).toPrecision(15));
}
