# AyvarAi

## Desarrollo local

1. Copia `.env.example` a `.env` y escribe tu clave de Gemini en `GEMINI_API_KEY`.
2. Inicia la app con `npm start` y abre `http://localhost:4200/`.

`npm start` arranca las funciones de Netlify en `http://127.0.0.1:8888` y el servidor de Angular con un proxy hacia `/.netlify/functions/*`, así que el chat funciona igual que en producción. `npm run serve` o `ng serve` inician solo el frontend y el chat responderá con error porque no hay backend.

En Netlify, configura `GEMINI_API_KEY` en las variables de entorno del sitio. Los iconos PWA se generan automáticamente antes de `npm start` y `npm run build`.

## Adjuntos

Puedes adjuntar hasta 4 imágenes (JPG, PNG, WebP o GIF) y hasta 4 archivos por mensaje: PDF (hasta 2,5 MB), Word (`.docx`), Excel (`.xlsx`), PowerPoint (`.pptx`), OpenDocument (`.odt`, `.ods`, `.odp`) y archivos de texto o código (hasta 6 MB). Los documentos de Office y OpenDocument se convierten a texto en el navegador (máximo 120 000 caracteres por archivo) y los PDF se envían directamente a Gemini. Los formatos binarios antiguos como `.doc`, `.xls` o `.ppt` no son compatibles; conviértelos a PDF o a su formato moderno.

This project was generated using [Angular CLI](https://github.com/angular/angular-cli) version 21.1.4.

## Code scaffolding

Angular CLI includes powerful code scaffolding tools. To generate a new component, run:

```bash
ng generate component component-name
```

For a complete list of available schematics (such as `components`, `directives`, or `pipes`), run:

```bash
ng generate --help
```

## Building

To build the project run:

```bash
ng build
```

This will compile your project and store the build artifacts in the `dist/` directory. By default, the production build optimizes your application for performance and speed.

## Running unit tests

To execute unit tests with the [Vitest](https://vitest.dev/) test runner, use the following command:

```bash
ng test
```

## Running end-to-end tests

For end-to-end (e2e) testing, run:

```bash
ng e2e
```

Angular CLI does not come with an end-to-end testing framework by default. You can choose one that suits your needs.

## Additional Resources

For more information on using the Angular CLI, including detailed command references, visit the [Angular CLI Overview and Command Reference](https://angular.dev/tools/cli) page.
