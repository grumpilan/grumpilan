export default {
  entry: {
    html: 'index.html',
    component: 'src/components/App.grum',
    css: 'src/css/style.css',
    js: 'src/js/script.js',
    assets: 'src/assets',
  },
  mountTarget: '#app',
  outDir: 'dist',
  dev: {
    port: 3000,
    host: 'localhost',
  },
  preview: {
    port: 4173,
    host: 'localhost',
  },
  build: {
    minify: true,
    sourcemap: false,
  },
};
