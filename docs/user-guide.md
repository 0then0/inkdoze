# User guide

InkDoze prepares images for the screen of your e-reader. Add your images, select the reader, then use **How to install** to find the steps for its firmware. [Open InkDoze](https://0then0.github.io/inkdoze/)

## Prepare and download images

1. Drop PNG, JPEG, WebP or supported HEIC files onto the page, or select **Add images**.
2. Search for your e-reader by model, generation or resolution. Use the filters below the search field to narrow the list by brand or screen type. Select **Custom size** to enter the width and height in **Manual settings**.
3. Check the preview and the line above the download buttons for the output size, format and colour mode. Use **Download image** for the selected image or the ZIP option for the batch.
4. Open **How to install** next to the download buttons for your model and firmware. The catalog also includes devices with a confirmed screen size and no documented installation method. [Device catalog](device-catalog.md)

Standard output defaults to the reader's screen dimensions, **Fill** framing and the recommended file format. **Automatic e-ink adjustment** adjusts contrast and midtones for each image. The output format can constrain colour mode and gray levels.

Crop and rotate an image below its preview. Open **Menu › Manual settings** to adjust framing, tone, format, zoom, position or e-ink simulation. Choose **All images** for batch defaults or **This image only** for individual processing settings. **Use batch settings** clears the selected image's overrides for the current output mode. You can rename each output in **Images**. [Image processing and file limits](image-processing.md)

## Continue a batch later

1. Once your images have loaded successfully, open **Menu › Local draft** and choose **Save draft**. Confirm if you want to replace the saved draft, then wait for **Draft saved** before closing the tab.
2. Reopen InkDoze at the same address in the same browser profile. Choose **Menu › Local draft › Restore draft** to reopen the images in order with their output names, reader, export mode, batch settings and individual edits. Confirm if you already have a batch open.
3. Use **Delete draft** to remove the saved copy from this browser. You can continue working with any images open in the tab.

InkDoze opens with an empty image list. Save again whenever you want the draft to include your latest edits. The draft holds one batch with up to 100 MiB of original files in total. The usual input limits still apply. If the batch exceeds the draft limit or the browser cannot finish writing it, you can still restore the previous draft. Clearing site data removes the draft. [Image processing and file limits](image-processing.md)

## Reuse batch settings

Open **Menu › Processing profiles**, select **Save batch settings as a profile** and enter a name. The list shows saved profiles for the selected reader or **Custom size** and the current output mode. Select a profile and choose **Apply profile** to update the batch defaults. The same list lets you rename or delete the selected profile.

Standard profiles store output size, framing, background, colour, tone, gray levels, dithering, format and JPEG quality. The CrossPoint full-screen mode shares standard profiles for the selected reader and applies their framing, background, tone and dithering. Saving a profile in that mode records the screen-sized 2-bit BMP settings. CrossPoint sleep overlay and Nickel Screensaver profiles each store only the framing choice for their own mode. Individual image settings take priority when rendering previews and downloads.

### Transfer a profile

1. Select a saved profile and choose **Export profile**. The downloaded JSON holds the saved settings, name, reader or **Custom size**, and output mode.
2. In another browser, select **Import profile**, choose the JSON file and review its settings. If the name is already in use for that reader and mode, confirm the suggested name or enter a different one.
3. Save the profile. To use it, select it under its model and output mode, then choose **Apply profile**.

Each file holds one profile. Image files, image names, per-image settings and local profile IDs are outside the profile file format. Imports accept JSON files up to 16 KiB. The collection holds up to 40 profiles, with names of up to 64 characters.

The browser stores profiles in site data independently of the offline app cache. Keep exported JSON files separately. If you clear site data, you can restore the profiles from those files as long as your InkDoze build supports their format version.

## Open InkDoze offline

1. While online, open InkDoze at `/inkdoze/`. Open **Menu › Offline** and select **Prepare for offline use**.
2. Wait for **Ready to open offline**. You can close the tab and reopen the same address without a connection, using the same browser profile.

The prepared app can add and export images, including the first HEIC photo, restore a local draft and import or export processing profiles. The offline cache holds the app files, while drafts, profiles and preferences use browser site storage.

Offline preparation requires Service Workers, Cache Storage, WebAssembly and space in site storage. If preparation fails, check storage and the connection, then select **Try again**. If the browser removes the cache or you clear site data, prepare again while online. [Browser requirements](#browser-support-and-privacy)

To update a prepared copy, go online and choose **Check for offline updates**. When **Update saved** appears, close all InkDoze tabs and reopen the app. The previous complete build remains usable if an update fails. [Self-hosting and offline support](development.md#hosting)

## Kindle Display Cover

1. Select a Kindle whose **How to install** panel lists a book-cover method, add an image and choose **Download EPUB for Kindle**.
2. Send the EPUB to your Kindle through Amazon's service. That step uploads the book to your Amazon account for conversion. [Send to Kindle](https://www.amazon.com/sendtokindle) · [Amazon's file transfer guide](https://digprjsurvey.amazon.com/csad/help/node/TCUBEdEkbIhK07ysFu)
3. Enable **Display Cover** in the Kindle settings and open the delivered book. Check **How to install** for the menu path for your firmware.

The sleep screen follows the most recently opened book. Display Cover availability depends on the model, firmware, region and ad settings. The automated tests check the generated book structure and cover image. [EPUB format details](image-processing.md#kindle-cover-epub)

## CrossPoint full-screen sleep image

1. Select your Xteink model (**X3**, **X4**, **X4 Pro** or **X4 Classic (X4C)**) and choose **CrossPoint full-screen sleep image**. Check the preview and adjust the framing, tone or dithering as needed.
2. With two or more images, choose **Review batch** to check faces, captions and edges before downloading. Each card shows the ZIP file name and a reduced view of the four-shade screen after dithering. Visible screens load first. If one fails, its card shows an error and the others keep loading.
3. Click a card or focus it and press **Enter** or **Space**. The editor opens with **This image only** selected. Adjust the crop or other settings, then choose **Back to batch** to return to the same card. To change batch defaults, select **All images** in **Manual settings**. Only screens affected by the changes need to render again.
4. Choose **Download sleep.bmp** and copy the file to the root of the SD card. For a batch, choose **Download sleep ZIP** and extract it to the root so the BMPs are directly inside `.sleep/`. You can download without opening the grid or waiting for it to finish.
5. On CrossPoint 2.0.0, open **Settings › Display › Sleep Screen** and select **Custom**. Set **Sleep Screen Cover Filter** to **None** to display all four shades.

The batch ZIP uses portable ASCII file names and resolves conflicts without regard to case. CrossPoint chooses a random image on each sleep when using the folder. A root-level `sleep.bmp` takes priority over `.sleep/`. Move the root file elsewhere to use the images in the folder. [CrossPoint 2.0.0 custom image guide](https://github.com/crosspoint-reader/crosspoint-reader/blob/2.0.0/USER_GUIDE.md#custom-images)

## CrossPoint sleep overlay

1. Add your images, select your e-reader and choose **CrossPoint sleep overlay**. The preview shows the placement over a sample reading page. Each PNG contains the overlay at the reader's screen size and keeps transparent areas.
2. For one image, choose **Download overlay** and copy `sleep-overlay.png` to the root of the SD card. For a batch, choose **Download overlay ZIP** and extract it to the root so the PNGs are directly inside `.sleep-overlay/`.
3. On CrossPoint 2.0.0, open **Settings › Display › Sleep Screen**. Select **Transparent** to show the overlay over the current screen or **Cover + Transparent** to use the last book cover.

CrossPoint picks a random image from the folder on each sleep. If you use the folder, move any root-level `sleep-overlay.bmp` and `sleep-overlay.png` elsewhere. The root BMP takes priority, followed by the root PNG, then the folder. [CrossPoint 2.0.0 overlay guide](https://github.com/crosspoint-reader/crosspoint-reader/blob/2.0.0/USER_GUIDE.md#transparent-overlay-images)

## Nickel Screensaver on Kobo Clara BW

This mode requires [Nickel Screensaver v1.3.1](https://github.com/redphx/nickel-screensaver/blob/v1.3.1/README.md) already installed on Kobo firmware 4.21.15015 or later. InkDoze exports images only. You manage the add-on and reader settings yourself.

1. Enable **Settings › Energy saving and privacy › Show book covers full screen**. Keep the stock folder `.kobo/screensaver/` in place. The add-on manages its contents and can move existing pictures to `.adds/screensaver/`. Keep a separate backup of any originals.
2. Select **Kobo Clara BW** and **Nickel Screensaver** in InkDoze. Load a transparent PNG with a frame or caption. Adjust the crop and placement over the sample page. Only the 1072 × 1448 overlay is saved.
3. Copy a single **Download overlay** PNG to `.adds/screensaver/`. For multiple images, choose **Download overlay ZIP** and extract it directly to the root of the Kobo. Merge the folders so the files land in `.adds/screensaver/` without an extra enclosing folder.
4. For an unobscured page, check the defaults in `.adds/screensaver/_settings.ini`. Under `[Book]`, `ColorOverlayAlpha=0` disables the colour layer. Under `[Glitch]`, `Enabled=false` leaves the screenshot undistorted.
5. Safely eject the Kobo. Open a book in Nickel and put the reader to sleep while the page is visible. The add-on captures that page only in the reading view. Other screens use a wallpaper or book cover.

The add-on picks a random image directly from `.adds/screensaver/` when reading. Use only transparent images with the lowercase `.png` extension there. A selected `.jpg` replaces the page and an opaque PNG hides it. [How the layers work](image-processing.md#nickel-screensaver)

## Browser support and privacy

Open InkDoze from a secure origin such as HTTPS or localhost. The browser needs `OffscreenCanvas`, module Web Workers and `createImageBitmap`. Draft and profile storage use IndexedDB. The automated browser tests cover Chromium, Firefox and WebKit, with a phone viewport and touch emulation in Chromium.

InkDoze processes images and profile files locally. The site serves the app and its decoder. Preparing for offline use copies those static files into the browser cache. The production page blocks network connections from application scripts. [Browser tests and build details](development.md)
