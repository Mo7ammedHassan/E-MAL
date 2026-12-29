export const toMinorUnits = (amount: number): number =>
  Math.round(Number(amount) * 100);

export const fromMinorUnits = (minorUnits: number): number =>
  Math.round(minorUnits) / 100;

export const roundCurrency = (amount: number): number =>
  fromMinorUnits(toMinorUnits(amount));

export const multiplyCurrency = (unitPrice: number, quantity: number): number =>
  fromMinorUnits(toMinorUnits(unitPrice) * Math.round(Number(quantity)));

export const sumCurrency = (amounts: number[]): number =>
  fromMinorUnits(
    amounts.reduce((acc, value) => acc + toMinorUnits(value), 0),
  );
