(() => {
 const params = new URLSearchParams(window.location.hash.slice(1));
 const value = params.get('token') || '';
 history.replaceState(null, '', window.location.pathname);
 document.querySelector('#verify-token').value = /^[a-f0-9]{64}$/.test(value) ? value : '';
})();
