<?php
// A theme stylesheet written to break an embedded viewer, on any page asked for with ?hostile=1:
// the kinds of rule a theme carries that reach into what a plugin puts on the page. The check
// reads LochViewer's strip and drawing on such a page.
add_action( 'wp_enqueue_scripts', function () {
	if ( isset( $_GET['hostile'] ) ) {
		wp_enqueue_style( 'test-hostile-theme', content_url( 'mu-plugins/test-hostile-theme.css' ), array(), '1' );
	}
}, 99 );
