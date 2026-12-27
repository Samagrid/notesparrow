import basicSsl from '@vitejs/plugin-basic-ssl';
import { defineConfig } from 'vite';

// Browsers only report every pen point on a secure page. localhost counts as
// secure, but a Wi-Fi address does not, so tablet mode serves HTTPS.
export default defineConfig(({ mode }) => ({
  plugins: mode === 'tablet' ? [basicSsl()] : [],
}));
