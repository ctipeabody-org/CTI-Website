/* CTI repository configuration: institutional repository. */
const CTI_REPO = {
  repository: 'ctipeabody-org/CTI-Website', // institutional home
  branch: 'main'
};
CTI_REPO.web = 'https://github.com/' + CTI_REPO.repository;
document.querySelectorAll('a[data-repo-path]').forEach(link => {
  const suffix = link.getAttribute('data-repo-path');
  link.href = CTI_REPO.web + (suffix ? '/' + suffix : '');
});
