/* Apex PPF funnel — client-side flow.
   Persists survey/schedule answers in sessionStorage so the thank-you page
   can echo a summary. Each step advances to the next via data-iw-next. */

(function () {
  var KEY = 'apex_ppf_funnel';

  function load() {
    try { return JSON.parse(sessionStorage.getItem(KEY)) || {}; }
    catch (e) { return {}; }
  }
  function save(data) {
    try { sessionStorage.setItem(KEY, JSON.stringify(data)); } catch (e) {}
  }

  // Chip / slot single-select visual state
  document.querySelectorAll('[data-single]').forEach(function (group) {
    group.addEventListener('change', function (e) {
      var name = group.getAttribute('data-single');
      group.querySelectorAll('label').forEach(function (l) { l.classList.remove('selected'); });
      var checked = group.querySelector('input:checked');
      if (checked && checked.closest('label')) checked.closest('label').classList.add('selected');
    });
  });

  // Form submit → store fields, advance to next step
  document.querySelectorAll('form[data-iw-action="submit"]').forEach(function (form) {
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var data = load();
      new FormData(form).forEach(function (value, key) { data[key] = value; });
      save(data);
      var next = form.getAttribute('data-iw-next');
      if (next) window.location.href = next;
    });
  });

  // Thank-you page summary
  var summary = document.getElementById('summary');
  if (summary) {
    var data = load();
    summary.querySelectorAll('[data-summary]').forEach(function (el) {
      var field = el.getAttribute('data-summary');
      if (data[field]) el.textContent = data[field];
    });
  }
})();
