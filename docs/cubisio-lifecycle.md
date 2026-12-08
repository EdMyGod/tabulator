# Жизненный цикл Tabulator в HTML-виджете Cubisio

`Tabulator.cubisioMount(widget, container, tableOptions, lifecycleOptions)` подключает одну таблицу к обновлениям одного HTML-виджета. Используйте сборку форка с API `cubisioMount`. Обычные таблицы продолжают создаваться через `new Tabulator(...)`.

## Контракт

| Параметр или метод | Поведение |
| --- | --- |
| `widget` | Экземпляр текущего виджета с `getDataset()`, `setRefreshCallback()` и `onDestroy()`. |
| `container` | Внешний HTML-элемент с положительной шириной и высотой. Создание начинается после подключения к DOM и появления размеров. Tabulator монтируется во вложенный узел. |
| `tableOptions` | Обычные настройки локальной таблицы. Данные предоставляет виджет. Высота по умолчанию равна `100%`. |
| `readContext(widget)` | Необязательная синхронная функция. Вызывается один раз на ревизию после чтения данных. Возвращайте снимок актуальных полей или настроек. |
| `transformData(rows, info)` | Необязательное преобразование в массив строк, синхронное или асинхронное. `info` содержит `widget`, `context`, `revision` и `signal`. |
| `columnTitles(info, data)` | Необязательная функция, возвращающая объект `{поле: заголовок}` или Promise такого объекта. Строки отображаются как текст. Редактируемые заголовки пропускаются. Для экспорта применяются определения колонок и `titleDownload`. |
| `preserveSelection` | По умолчанию `false`. При `true` восстанавливаются ключи допустимых строк из новой выборки. Выбор родителя при восстановлении сохраняет прежние выбранные ключи, в том числе у детей. Вновь появившиеся дети получают своё обычное состояние. |
| `onError(error, {phase, revision})` | Необязательный обработчик для диагностики этапов `mount`, `read`, `transform`, `replaceData` и `titles`. По умолчанию ошибка выводится в консоль. |
| `controller.ready` | Promise возвращает таблицу после штатного `tableBuilt` и успешного применения первой актуальной ревизии. Если монтаж уничтожен раньше, возвращается `undefined`. После ошибки чтения или обновления следующий успешный refresh может завершить ожидание. |
| `controller.getTable()` | Возвращает готовую таблицу до её уничтожения. |
| `controller.refresh()` | Снимает очередной локальный снимок через API виджета. Обработчик Cubisio вызывает этот же путь. |
| `controller.destroy()` | Идемпотентное освобождение ресурсов. Cubisio вызывает его через `onDestroy`. |

`getDataset()` вызывается один раз на монтаж и один раз на каждое уведомление или ручной `refresh()`. `undefined` и пустой массив обрабатываются как пустая выборка. Актуальная ревизия вытесняет ожидающие. Устаревший результат преобразования отбрасывается, `AbortSignal` помогает завершить пользовательскую асинхронную работу. Уже вызванный `replaceData` завершается перед следующей заменой. После уничтожения контроллер пропускает состояния и результаты такой операции.

Повторный монтаж той же пары `widget` и `container` возвращает прежний контроллер. Новый контейнер для того же виджета начинает новый монтаж. У двух разных виджетов должны быть отдельные контейнеры.

### Владение обработчиком

`setRefreshCallback` устанавливает единственный обработчик штатного обновления данных вместо `draw()`. Вызывая `cubisioMount`, выделите этот слот таблице на время жизни HTML-разметки. Конкурирующие подписчики должны координироваться в коде виджета.

При уничтожении контроллер делает зарегистрированную функцию безопасной заглушкой и освобождает её ссылку на таблицу. Он оставляет слот Cubisio в покое. Удаление функции через сеттер могло бы стереть чужой обработчик либо нарушить refresh, который до асинхронного запроса уже выбрал ветку callback. При ручном уничтожении обычное обновление может продолжать обходить `draw()` до следующего монтажа или явного переназначения слота владельцем виджета. Если среда поставляет callback со старой серверной выборкой после более новой, без номера ревизии от самой платформы адаптер видит только порядок доставленных вызовов.

`updateStyles` использует штатный `draw()`. В simple mode перед заменой прежнего HTML Cubisio вызывает `onDestroy`, а новый IIFE монтирует новый DOM. Поведение iframe и встроенных дочерних виджетов требует отдельной проверки. В частности, замена `draw()/renderSimple()` может менять порядок обновления дочерних виджетов. Этот API рассчитан на локальную таблицу без собственного `fetch`, `wrapQuery`, серверной пагинации и публикации глобальных фильтров или операций.

### Состояние и итоги

При `replaceData` сохраняются локальные сортировка, фильтры по колонкам, header filters и доступная позиция прокрутки. Если новое содержимое короче, браузер ограничивает позицию. Для дерева восстанавливаются раскрытие и закрытие известных узлов. Новые узлы используют `dataTreeStartExpanded`. Ключ ряда, которого больше нет в выборке, исключается из состояния при применении обновления. Компоненты строк следует заново получать из готовой таблицы после обновления.

Передавайте в `index` устойчивый ключ, уникальный во всём дереве. Одинаковая сущность должна сохранять ключ и тип значения при фильтрации и перестановке массива. Для составного ключа подходит `JSON.stringify([кодУровня, кодРодителя, кодСтроки])`, если эти коды стабильны. Позиция массива, заголовок и имя пользователя для этого не подходят.

`recalcOnRowSelection: true` обновляет `selectedSum`, отношение сумм и другие расчёты Cubisio на конечном выделении. Отметки «информационная строка» и исключения КВР задаёт бизнес-логика виджета. В показанном ниже примере КВР 131, 132 и 133 остаются видимыми, а в поля, используемые для итогов, попадает `null`. Применяйте такое правило к тем показателям, методика которых его предусматривает.

## Миграция для автора или ИИ-помощника Cubisio

Подключите один комплект JS и CSS одной сборки форка через поддерживаемый вашим стендом механизм подключения ресурсов. Для браузерной сборки используйте `dist/js/tabulator.min.js` и соответствующий CSS, например `dist/css/tabulator_cubisio.min.css`. После сборки на тестовом контуре проверьте `typeof Tabulator.cubisioMount === "function"`.

В HTML-слот поместите уникальную оболочку. DoT используется только для идентификатора. Прежнюю передачу массива через DoT и `data: Tabulator.cubisioData(...)` уберите из JS-слота мигрируемого виджета.

```html
<section id="tabulator-{{=getId()}}">
  <div class="cubisio-table-shell" data-table></div>
  <div data-table-status role="status"></div>
</section>
```

```css
.cubisio-table-shell {
  width: 100%;
  height: 320px;
  min-width: 0;
}
```

В JS-слоте используйте IIFE. DoT может выполнить этот слот снова после обновления стилей. Переменные `const` и `let` внутри IIFE принадлежат конкретному запуску. Настройте алиасы аргументов среза в Cubisio, чтобы `getDataset()` возвращал поля под этими именами.

### Обычная таблица

```js
(() => {
  const widgetId = {{=JSON.stringify(getId())}};
  const root = document.getElementById("tabulator-" + widgetId);
  if (!root) return;

  const widget = typeof getCurrentWidget === "function"
    ? getCurrentWidget()
    : JSB.getInstance(widgetId);
  const status = root.querySelector("[data-table-status]");
  Tabulator.cubisioMount(widget, root.querySelector("[data-table]"), {
    index: "rowKey",
    columns: [
      {title: "Статья", field: "label", headerFilter: "input"},
      Tabulator.cubisioMoneyColumn("Сумма", "amount")
    ]
  }, {
    readContext: () => ({unit: root.dataset.unit || "руб."}),
    transformData: rows => rows.map(row => ({
      ...row,
      rowKey: JSON.stringify(["expense", row.organizationCode, row.expenseCode])
    })),
    columnTitles: ({context}) => ({amount: "Сумма, " + context.unit}),
    onError: (error, {phase}) => {
      status.textContent = "Не удалось обновить таблицу. Попробуйте обновить виджет.";
      console.error(phase, error);
    }
  }).ready.then(table => {
    if (!table) return;
    status.textContent = "";
    table.on("dataProcessed", () => { status.textContent = ""; });
  });
})();
```

Для действий с таблицей, например кнопки Excel, сначала дождитесь `controller.ready`. Подключите XLSX тем же способом, который уже используется в виджете, и сохраните вызов `table.download("xlsx", ...)` или `table.downloadExcelMod(...)`.

### Иерархическая таблица

Следующий JS-слот использует тот же HTML и CSS. Источник передаёт стабильный `code`, `parentCode`, `organizationCode`, `label`, `kvr`, `actual` и `plan`. Коды уникальны внутри организации, родительские связи образуют дерево.

```js
(() => {
  const widgetId = {{=JSON.stringify(getId())}};
  const root = document.getElementById("tabulator-" + widgetId);
  if (!root) return;

  const widget = typeof getCurrentWidget === "function"
    ? getCurrentWidget()
    : JSB.getInstance(widgetId);
  const informational = new Set([131, 132, 133]);
  const keyOf = (org, code) => JSON.stringify([org, code]);

  function buildTree(rows) {
    const byKey = new Map();
    for (const row of rows) {
      const rowKey = keyOf(row.organizationCode, row.code);
      if (byKey.has(rowKey)) throw new Error("Повторяющийся код строки " + rowKey);
      const include = !informational.has(Number(row.kvr));
      byKey.set(rowKey, {
        ...row, rowKey,
        actualForTotals: include ? row.actual : null,
        planForTotals: include ? row.plan : null
      });
    }

    const roots = [];
    for (const row of byKey.values()) {
      const parent = row.parentCode == null ? undefined
        : byKey.get(keyOf(row.organizationCode, row.parentCode));
      if (parent) (parent._children ||= []).push(row);
      else roots.push(row);
    }
    return roots;
  }

  Tabulator.cubisioMount(widget, root.querySelector("[data-table]"), {
    index: "rowKey",
    dataTree: true,
    dataTreeStartExpanded: false,
    dataTreeChildColumnCalcs: true,
    selectableRows: true,
    recalcOnRowSelection: true,
    columns: [
      {title: "Строка", field: "label"},
      Tabulator.cubisioMoneyColumn("Факт", "actual", {bottomCalc: false}),
      Tabulator.cubisioMoneyColumn("Факт для итогов", "actualForTotals"),
      Tabulator.cubisioRatioPercentColumn("Исполнение", "ratio", "actualForTotals", "planForTotals")
    ]
  }, {transformData: buildTree, preserveSelection: true});
})();
```

Если источник содержит одновременно агрегированные строки родителей и детали, определите уровень расчёта до подключения `dataTreeChildColumnCalcs`, чтобы суммы не задваивались.

## Пилот на корпоративном стенде 2.0.61

1. Создайте копию тестового дашборда с обычным и иерархическим simple-виджетами. Закрепите одну проверенную сборку JS и CSS, подключите синтетический срез и сопоставьте алиасы.
2. Начните со скрытой вкладки. Откройте её и проверьте, что `ready` вернул ровно одну таблицу. Повторите с двумя виджетами на странице и убедитесь, что каждый использует свой DOM и свои данные.
3. Откройте ветку дерева, выберите строки, задайте сортировку, локальный фильтр и прокрутку. Быстро примените глобальный фильтр A → B → очистить. Проверьте прежний экземпляр таблицы, ключи оставшихся строк и отсутствие прежнего выделения у строк, однажды исчезнувших из применённой выборки.
4. На обычной и ветвящейся выборке сверьте сумму, отношение сумм и отрицательные значения вручную. Проверьте информационные КВР и экспорт Excel до и после обновления. Смените стили и проверьте новый монтаж.
5. Закройте виджет во время обновления и откройте его снова. Проверьте консоль, отсутствие поздних изменений старого DOM и обработку пустого среза. Зафиксируйте версию Cubisio и браузера, исходные и конечные ключи, число запусков JS и число callback. Результат этого пилота требуется отдельно для КИС 2.0.61.
