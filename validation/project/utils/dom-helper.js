function renderTaskItem(container, task) {
  const item = document.createElement('li');

  const titleEl = document.createElement('span');
  titleEl.textContent = task.title;

  const descEl = document.createElement('div');
  descEl.innerHTML = task.description;

  item.appendChild(titleEl);
  item.appendChild(descEl);
  container.appendChild(item);
}

function renderError(container, errorMsg) {
  container.textContent = errorMsg;
}

function clearList(container) {
  container.innerHTML = '';
}

module.exports = { renderTaskItem, renderError, clearList };
