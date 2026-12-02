"use strict";

const { errors } = require("@strapi/utils");

/**
 * True when CKEditor HTML has nothing in it: no text, image, video, table or
 * divider. An editor that is cleared gives "" or "<p>&nbsp;</p>".
 */
function isBlank(html) {
  const value = String(html ?? "");
  if (/<(img|iframe|oembed|table|hr)\b|data-oembed-url=/i.test(value)) return false;
  return !value.replace(/<[^>]*>/g, "").replace(/&nbsp;|\s/g, "");
}

module.exports = {
  /**
   * Refuses a save that would empty the `body` of a post that has one. `body`
   * is the whole article, so an empty one is never intended: it means the
   * editor opened without the saved article (or it was deleted by accident),
   * and saving would wipe the post. The admin panel shows this message and
   * nothing is written, so reloading the page brings the article back.
   */
  async beforeUpdate(event) {
    const { data, where } = event.params;
    if (!data || !Object.hasOwn(data, "body") || !isBlank(data.body)) return;

    const current = await strapi.db
      .query("api::blog.blog")
      .findOne({ where, select: ["id", "body"] });

    if (current && !isBlank(current.body)) {
      throw new errors.ApplicationError(
        "The article body is empty, so this save was blocked to protect the saved article. " +
          "Reload the page to load the article again. To remove the post, unpublish or delete it instead.",
      );
    }
  },
};
