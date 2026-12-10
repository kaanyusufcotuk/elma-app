import { test } from "node:test";
import assert from "node:assert/strict";
import { freePath, galleryItem, linkTo, pictureLinkProblem } from "../src/edit/media.ts";

test("links name the file, or its path when the name is not unique", () => {
  assert.equal(linkTo("Music/Waltz.mp3", ["Music/Waltz.mp3", "Maps/x.png"]), "[[Waltz.mp3]]");
  assert.equal(linkTo("Images/map.png", ["Images/map.png", "Maps/map.png"]), "[[Images/map.png]]");
});

test("a free name in the folder, as Elma Entry's saveBinary", () => {
  assert.equal(freePath("Music", "Waltz.mp3", []), "Music/Waltz.mp3");
  assert.equal(freePath("Music", "Waltz.mp3", ["Music/Waltz.mp3", "Music/Waltz 2.mp3"]), "Music/Waltz 3.mp3");
  assert.equal(freePath("Images", "a:b#c.png", []), "Images/a b c.png");
});

test("gallery items and picture links", () => {
  assert.equal(galleryItem("The [harbour]", "[[Port.png]]", true), "[[Port.png|The harbour]]");
  assert.equal(galleryItem("", "https://x/y.png", false), "https://x/y.png");
  assert.equal(galleryItem("Winter", "https://x/y.png", false), "[Winter](https://x/y.png)");
  assert.equal(pictureLinkProblem("https://drive.google.com/file/d/abcdefghijkl/view"), null);
  assert.match(pictureLinkProblem("https://drive.google.com/drive/folders/abc")!, /folder link/);
  assert.match(pictureLinkProblem("drive.google.com")!, /https/);
});
