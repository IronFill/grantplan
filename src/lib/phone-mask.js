// Маска українського номера для полів форм: у полі завжди «+380» і до дев'яти
// цифр після нього. Одна на форму запису й квіз, щоб вони не розійшлися.

const PREFIX = '+380';

/**
 * Зводить введене до +380XXXXXXXXX (не більше дев'яти цифр після коду).
 * Знімає код країни (якщо є) і національний нуль (050 → 50) ПЕРЕД тим, як
 * повернути префікс, інакше «+380» + «0501234567» давало б «+3800501234567».
 */
export function formatPhone(value) {
  let raw = String(value ?? '');
  // Цифри, набрані ПЕРЕД префіксом (курсор стояв на початку поля: так буває,
  // коли фокус на поле ставить скрипт після помилки), переносимо за префікс.
  // Без цього «0» перед «+380» перетворювалось на «+380380…», і людина,
  // нічого не помітивши, лишала чужий номер.
  const at = raw.indexOf(PREFIX);
  if (at > 0) raw = PREFIX + raw.slice(0, at) + raw.slice(at + PREFIX.length);

  let digits = raw.replace(/\D/g, '');
  // Код країни знімаємо, доки цифр більше, ніж у номері: повний номер, вставлений
  // у поле з уже набраним «+380», приносить другий код.
  do {
    if (digits.startsWith('380')) digits = digits.slice(3);
    digits = digits.replace(/^0+/, '');
  } while (digits.length > 9 && digits.startsWith('380'));
  return '+' + ('380' + digits).slice(0, 12);
}

/** Вмикає маску на полі: після кожної зміни значення нормалізується, курсор іде в кінець. */
export function attachPhoneMask(input) {
  input.addEventListener('input', () => {
    input.value = formatPhone(input.value);
    input.setSelectionRange(input.value.length, input.value.length);
  });
  // Курсор не має стояти всередині «+380»: ставимо його в кінець, щойно поле
  // отримало фокус без виділення (клік по префіксу, фокус зі скрипта).
  const caretAfterPrefix = () => {
    const { selectionStart, selectionEnd, value } = input;
    if (selectionStart === selectionEnd && (selectionStart ?? 0) < PREFIX.length && value.startsWith(PREFIX)) {
      input.setSelectionRange(value.length, value.length);
    }
  };
  input.addEventListener('focus', caretAfterPrefix);
  input.addEventListener('click', caretAfterPrefix);
}
