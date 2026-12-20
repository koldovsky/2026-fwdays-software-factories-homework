import { filesTab } from '/target/model.mjs';
import { order as lexical } from '/target/lexical.mjs';
import { order as numeric } from '/target/numeric.mjs';

const {files,traces}=await fetch('/data.json').then(r=>r.json());
const tabs=[filesTab(files,lexical),filesTab(files,numeric)];
const $=selector=>document.querySelector(selector);
const panels=tabs.map((_,i)=>{
  const panel=$('#panel').content.firstElementChild.cloneNode(true);
  const trace=traces[i];
  panel.className=trace.decision==='ACCEPTED'?'accepted':'rejected';
  panel.querySelector('h2').textContent=i?'Числове порівняння':'Текстове порівняння';
  panel.querySelector('.method').textContent=i?'Порівнюємо кількість байтів':'Порівнюємо цифри зліва направо';
  panel.querySelector('.score').textContent=trace.decision+' · '+trace.passed+'/'+trace.total;
  panel.querySelector('small').textContent='Demo SHA-256 · '+trace.hash.slice(0,16);
  $('.pair').append(panel);
  return panel;
});
function render(action) {
  const [left,right]=tabs.map(tab=>tab.dispatch(action));
  $('#cycle b').textContent=right.label;
  const same=left.names.join()===right.names.join();
  $('#hint').textContent=same?'Наступне натискання покаже найменші файли.':'Різні позиції виділено кольором.';
  [left,right].forEach((view,i)=>{
    const rows=view.names.map((name,j)=>{
      const row=document.createElement('li');
      const size=files.find(f=>f.name===name).size;
      const label=document.createElement('strong');
      label.textContent=name;
      const bytes=document.createElement('span');
      bytes.textContent=size+' Б';
      row.append(label,bytes);
      row.classList.toggle('different',left.names[j]!==right.names[j]);
      return row;
    });
    panels[i].querySelector('ol').replaceChildren(...rows);
  });
  $('#reason').textContent=same?'Початковий порядок однаковий. Перейдіть до сортування за розміром, щоб виявити дефект.'
    :'У тексті «1000» починається з «1», а «90» — з «9». Числове порівняння правильно визначає, що 90 < 1000.';
}
$('#cycle').onclick=()=>render('click');
$('#reset').onclick=()=>render('reopen');
render('reopen');
