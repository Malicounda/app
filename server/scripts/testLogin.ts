async function main() {
  try {
    const res = await fetch('http://localhost:3000/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        identifier: '618834/D',
        password: '',
        domain: 'ALERTE',
      }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      console.log('STATUS:', res.status);
      console.log('ERROR:', data);
      return;
    }
    console.log('SUCCESS:', data);
  } catch (err: any) {
    console.log('ERROR:', err?.message || err);
  }
}

main();
