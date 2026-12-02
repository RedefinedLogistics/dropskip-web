/**
 * Strapi admin customisation: the CKEditor 5 preset used by the Blog `body`
 * field (@_sh/strapi-plugin-ckeditor).
 *
 * What it allows is deliberately matched to what the website renders and
 * styles (src/lib/blog-html.js and src/styles/blog.css), so nothing an editor
 * can make here is silently dropped on the site:
 *
 *  - Headings 1-3. The post title is already the page's <h1>, so Heading 1
 *    inside the article is best kept for rare, top-level breaks; Heading 2
 *    is the usual section heading.
 *  - Text alignment is saved as classes (text-left, ...), not inline styles,
 *    so the site keeps control of how it looks.
 *  - Tables: header rows and columns, insert/remove rows and columns, merge
 *    and split cells, captions. No colour/border pickers, so every table
 *    follows the site's table style.
 *  - Images come from the Media Library (or are dragged/pasted in, which
 *    uploads them to the Media Library), with alt text, captions, alignment
 *    and resizing.
 *  - Video: paste a YouTube or Vimeo link. `previewsInData` saves a real
 *    <iframe> rather than an <oembed> placeholder, so the site needs no
 *    client-side embed script. Other providers are removed, because the site
 *    only allows iframes from those two.
 */

import {
  Alignment,
  Autoformat,
  AutoImage,
  AutoLink,
  BlockQuote,
  Bold,
  Essentials,
  Heading,
  HorizontalLine,
  Image,
  ImageCaption,
  ImageResize,
  ImageStyle,
  ImageTextAlternative,
  ImageToolbar,
  ImageUpload,
  Italic,
  Link,
  LinkImage,
  List,
  MediaEmbed,
  Paragraph,
  PasteFromOffice,
  RemoveFormat,
  Strikethrough,
  Table,
  TableCaption,
  TableToolbar,
  Underline,
} from "ckeditor5";
import {
  setPluginConfig,
  StrapiMediaLib,
  StrapiUploadAdapter,
} from "@_sh/strapi-plugin-ckeditor";

const blogPreset = {
  name: "blog",
  description: "Blog article: tables, images, YouTube/Vimeo",
  editorConfig: {
    licenseKey: "GPL",
    plugins: [
      Essentials,
      Paragraph,
      Heading,
      Bold,
      Italic,
      Underline,
      Strikethrough,
      RemoveFormat,
      Link,
      AutoLink,
      List,
      BlockQuote,
      Alignment,
      HorizontalLine,
      Autoformat,
      PasteFromOffice,
      Table,
      TableToolbar,
      TableCaption,
      Image,
      ImageCaption,
      ImageStyle,
      ImageToolbar,
      ImageResize,
      ImageTextAlternative,
      ImageUpload,
      AutoImage,
      LinkImage,
      MediaEmbed,
      StrapiMediaLib,
      StrapiUploadAdapter,
    ],
    toolbar: {
      items: [
        "heading",
        "|",
        "bold",
        "italic",
        "underline",
        "strikethrough",
        "link",
        "|",
        "alignment",
        "|",
        "bulletedList",
        "numberedList",
        "blockQuote",
        "|",
        "insertTable",
        "strapiMediaLib",
        "mediaEmbed",
        "horizontalLine",
        "|",
        "removeFormat",
        "|",
        "undo",
        "redo",
      ],
      shouldNotGroupWhenFull: false,
    },
    heading: {
      options: [
        { model: "paragraph", title: "Paragraph", class: "ck-heading_paragraph" },
        { model: "heading1", view: "h1", title: "Heading 1", class: "ck-heading_heading1" },
        { model: "heading2", view: "h2", title: "Heading 2", class: "ck-heading_heading2" },
        { model: "heading3", view: "h3", title: "Heading 3", class: "ck-heading_heading3" },
      ],
    },
    alignment: {
      options: [
        { name: "left", className: "text-left" },
        { name: "center", className: "text-center" },
        { name: "right", className: "text-right" },
        { name: "justify", className: "text-justify" },
      ],
    },
    link: {
      defaultProtocol: "https://",
    },
    table: {
      contentToolbar: [
        "tableColumn",
        "tableRow",
        "mergeTableCells",
        "toggleTableCaption",
      ],
      defaultHeadings: { rows: 1 },
    },
    image: {
      resizeUnit: "%",
      resizeOptions: [
        { name: "resizeImage:original", value: null, label: "Original" },
        { name: "resizeImage:50", value: "50", label: "50%" },
        { name: "resizeImage:75", value: "75", label: "75%" },
      ],
      styles: {
        options: ["block", "alignBlockLeft", "alignBlockRight", "alignLeft", "alignRight"],
      },
      toolbar: [
        "imageStyle:block",
        "imageStyle:alignBlockLeft",
        "imageStyle:alignBlockRight",
        "|",
        "imageStyle:alignLeft",
        "imageStyle:alignRight",
        "|",
        "resizeImage",
        "|",
        "toggleImageCaption",
        "imageTextAlternative",
        "linkImage",
      ],
    },
    mediaEmbed: {
      previewsInData: true,
      removeProviders: [
        "dailymotion",
        "spotify",
        "instagram",
        "twitter",
        "googleMaps",
        "flickr",
        "facebook",
      ],
    },
  },
};

export default {
  config: {},
  register() {
    // Replaces the plugin's default presets: the blog is the only field that
    // uses CKEditor, and one preset keeps the Content-Type Builder simple.
    setPluginConfig({ presets: [blogPreset] });
  },
  bootstrap() {},
};
