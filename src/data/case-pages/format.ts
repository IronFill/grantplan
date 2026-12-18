/** Сума в гривні, як її пишуть у кейсах: «180 300 ₴». */
export const uah = (n: number) => n.toLocaleString('uk-UA').replace(/,/g, ' ') + ' ₴';

export const sum = (rows: { sum: number }[]) => rows.reduce((a, b) => a + b.sum, 0);
