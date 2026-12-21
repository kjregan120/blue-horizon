/** A worker's timer keeps its pace while the page is in the background, where the page's own slow to a crawl. */
setInterval(() => postMessage(0), 33);
