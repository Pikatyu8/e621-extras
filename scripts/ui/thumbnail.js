E621X.define('thumbnail', ['utils', 'dom', 'layout'], (U, D, Layout) => {
  'use strict';
  const { el, icon, formatCount, formatDate } = D;

  function createPin(position, gen) {
    return el('div', {
      class: `e621x-pin e621x-pin--${position}`,
      title: `Generation ${gen}`,
      text: gen
    });
  }

  function createStat(extraClass, iconName, value) {
    return el('span', { class: `thm-desc-m ${extraClass}` }, [icon(iconName, 16), ` ${value}`]);
  }

  /* Builds a card in the site's own thumbnail markup (so site CSS/JS treat it as native).
   * Card size and object-fit come from CSS variables set by the container (Layout.applyLayoutVars). */
  function createThumbnail(post, options = {}) {
    const {
      layout = Layout.getLayoutSettings(),
      gen = 1,
      hasParent = false,
      hasChildren = false,
      enablePins = true
    } = options;

    const rating = (post.rating || 's').toLowerCase();
    const ratingClass = rating === 's' ? 'rating-safe' : (rating === 'q' ? 'rating-questionable' : 'rating-explicit');
    const allTags = U.getPostTagString(post);
    const flagsStr = U.getPostFlagsString(post);

    const ext = U.getPostExt(post);
    const fallbackUrl = U.siteUrl('/images/download-preview.png');
    const rawPreviewUrl = U.getPostPreviewUrl(post);
    const hasPreview = Boolean(rawPreviewUrl && ext !== 'swf');
    const previewUrl = hasPreview ? rawPreviewUrl : fallbackUrl;
    const isDataUrl = previewUrl.startsWith('data:');
    const explicitWebp = U.getPostPreviewWebp(post);
    const previewWebp = (hasPreview && !isDataUrl)
      ? (explicitWebp || previewUrl.replace(/\.[a-zA-Z0-9]+$/, '.webp'))
      : null;

    const score = U.getPostScore(post);
    const favCount = U.getPostFavCount(post);
    const commentCount = U.getPostCommentCount(post);
    const dims = U.getPostDimensions(post);

    const isDeleted = flagsStr.includes('deleted');
    const isFlagged = flagsStr.includes('flagged');
    const isPending = flagsStr.includes('pending');
    const statusStr = isDeleted ? 'deleted' : (isFlagged ? 'flagged' : (isPending ? 'pending' : 'active'));
    const vote = U.getPostVote(post);

    const hasParentPost = hasParent || U.getPostHasParent(post);
    const hasChildrenPost = hasChildren || U.getPostHasChildren(post);

    const hoverText = `Rating: ${rating}\nID: ${post.id}\nDate: ${formatDate(post.created_at)}\nStatus: ${statusStr}\nScore: ${score}\n\n${allTags}`;

    const img = el('img', {
      class: 'thm-img-thumb',
      src: previewUrl,
      alt: `post #${post.id}`,
      fetchpriority: 'high'
    });
    img.addEventListener('error', () => {
      if (!img.src.startsWith('data:')) img.src = fallbackUrl;
    }, { once: true });

    const pictureChildren = [];
    if (previewWebp) {
      pictureChildren.push(el('source', { type: 'image/webp', srcset: previewWebp }));
    }
    if (!isDataUrl) {
      const isPngPreview = /\.png(?:\?|$)/i.test(previewUrl);
      pictureChildren.push(el('source', { type: isPngPreview ? 'image/png' : 'image/jpeg', srcset: previewUrl }));
    }
    pictureChildren.push(img);

    const picture = el('picture', {}, pictureChildren);

    const link = el('a', {
      class: 'thm-link',
      href: `/posts/${post.id}`,
      target: '_blank',
      rel: 'noopener',
      title: hoverText,
      'data-hover-text': hoverText,
      'data-file-ext': ext
    }, [
      picture,
      layout.showRibbons && hasParentPost && el('div', { class: 'ribbon left', title: 'Has a parent post.' }),
      layout.showRibbons && hasChildrenPost && el('div', { class: 'ribbon right', title: 'Has children.' })
    ]);

    const isNegative = score < 0;
    const scoreClass = isNegative ? 'thm-score-negative' : (score > 0 ? 'thm-score-positive' : '');

    const desc = el('div', { class: `thm-desc thm-rating-${rating}` }, [
      el('span', { class: 'thm-desc-a' }, [
        createStat(`thm-score ${scoreClass}`, isNegative ? 'arrow_down_dash' : 'arrow_up_dash', formatCount(Math.abs(score))),
        createStat('thm-favorites', 'star', formatCount(favCount)),
        createStat('thm-comments', 'messages_square', formatCount(commentCount))
      ]),
      el('span', { class: `thm-desc-b thm-rating`, text: rating.toUpperCase() })
    ]);

    return el('article', {
      class: `thumbnail e621x-thumb ${ratingClass} filter-matches`,
      'data-id': post.id,
      'data-flags': flagsStr,
      'data-tags': allTags,
      'data-rating': rating,
      'data-file-ext': ext,
      'data-width': dims.width,
      'data-height': dims.height,
      'data-size': dims.size,
      'data-created-at': JSON.stringify(post.created_at || ''),
      'data-uploader': U.getPostUploader(post),
      'data-uploader-id': post.uploader_id ?? post.uploaderId ?? '',
      'data-score': score,
      'data-fav-count': favCount,
      'data-is-favorited': String(U.getPostIsFavorited(post)),
      'data-vote': String(vote),
      'data-comment-count': commentCount,
      'data-pools': Array.isArray(post.pools) ? post.pools.join(' ') : (post.pools || ''),
      'data-md5': dims.md5,
      'data-preview-url': previewUrl,
      'data-preview-webp': previewWebp || '',
      'data-sample-url': U.getPostSampleUrl(post),
      'data-file-url': U.getPostFileUrl(post),
      'data-preview-width': post.files?.preview?.width ?? post.preview?.width ?? post.preview_width ?? 0,
      'data-preview-height': post.files?.preview?.height ?? post.preview?.height ?? post.preview_height ?? 0
    }, [
      enablePins && hasParentPost && createPin('top', gen),
      enablePins && hasChildrenPost && createPin('bottom', gen),
      link,
      desc
    ]);
  }

  return { createThumbnail };
});